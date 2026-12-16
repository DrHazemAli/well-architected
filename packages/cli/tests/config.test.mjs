import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { ConfigService } from "../dist/domain/config/ConfigService.js";
import { modelConfigSections, ModelConfigService } from "../dist/domain/config/ModelConfigService.js";
import { parseModelSettings, parsePricingTable, resolveModelSelection } from "../dist/domain/modelConfig.js";
import { YamlConfigRepository, USER_CONFIG_FILENAME } from "../dist/infrastructure/config/YamlConfigRepository.js";
import { NodeFileStore } from "../dist/infrastructure/files/NodeFileStore.js";
import { SystemClock } from "../dist/core/clock.js";

const env = (values = {}) => ({
  get: (name) => values[name],
  cwd: () => process.cwd(),
  home: () => values.HOME ?? "/tmp/wa-test-home",
});

class MemoryRepository {
  constructor(value, project = undefined) {
    this.value = value;
    this.project = project;
    this.saved = undefined;
    this.savedProject = undefined;
    this.projectCwd = undefined;
  }
  async loadUser() { return this.value; }
  async saveUser(value) { this.saved = value; }
  async loadProject(cwd) { this.projectCwd = cwd; return this.project; }
  async saveProject(cwd, value) { this.projectCwd = cwd; this.savedProject = value; }
}

test("model config validates, rejects secrets/unknown keys, and resolves precedence", async () => {
  const issues = [];
  const parsed = parseModelSettings({
    provider: "openai",
    model: "custom-model",
    credentialEnv: "MY_KEY",
    capabilities: { toolCalling: "supported" },
  }, "models", issues);
  assert.deepEqual(issues, []);
  assert.equal(parsed.provider, "openai");
  assert.equal(parsed.credentialEnv, "MY_KEY");

  const badIssues = [];
  parseModelSettings({ provider: "openai", apiKey: "literal", capabilities: { toolCalling: "maybe" } }, "models", badIssues);
  assert.ok(badIssues.some((issue) => /unknown config key/.test(issue.message)));
  assert.ok(badIssues.some((issue) => /supported, unsupported or unknown/.test(issue.message)));

  const select = resolveModelSelection(
    { model: "flag-model" },
    { provider: "openai", model: "user-model", credentialEnv: "USER_KEY" },
    env({ WA_MODEL: "env-model", OPENAI_API_KEY: "secret" }),
  );
  assert.equal(select.provider, "openai");
  assert.equal(select.model, "flag-model");
  assert.equal(select.keyEnv, "USER_KEY");

  const pricingIssues = [];
  assert.deepEqual(parsePricingTable({ openai: { "gpt": { input: 1, output: 2 } } }, "pricing", pricingIssues), { openai: { gpt: { input: 1, output: 2 } } });
  assert.deepEqual(pricingIssues, []);
});

test("ConfigService rejects unknown sections, version mismatch and literal secrets", async () => {
  const service = new ConfigService(new MemoryRepository({ version: 1, models: { provider: "openai" } }), modelConfigSections());
  const loaded = await service.load();
  assert.equal(loaded.sections.models.provider, "openai");

  await assert.rejects(
    () => new ConfigService(new MemoryRepository({ version: 2 }), modelConfigSections()).load(),
    /version: must be 1/,
  );
  await assert.rejects(
    () => new ConfigService(new MemoryRepository({ version: 1, extra: true }), modelConfigSections()).load(),
    /unknown config key extra/,
  );
  await assert.rejects(
    () => new ConfigService(new MemoryRepository({ version: 1, models: { provider: "openai", credentialEnv: "sk-123456789012345678901234567890" } }), modelConfigSections()).load(),
    /literal credential|environment variable name/,
  );
});

test("ConfigService is generic over registered sections and supports project overrides", async () => {
  const sections = new Map([
    ["models", { key: "models", parse: (value, path, issues) => {
      if (typeof value !== "object" || value === null || Array.isArray(value)) issues.push({ path, message: "must be a mapping" });
      return value;
    } }],
    ["custom", { key: "custom", parse: (value, path, issues) => {
      if (typeof value !== "object" || value === null || Array.isArray(value)) issues.push({ path, message: "must be a mapping" });
      return value;
    } }],
  ]);
  const repo = new MemoryRepository(
    { version: 1, models: { provider: "openai", model: "user-model" }, custom: { enabled: true, items: ["a"] } },
    { version: 1, models: { model: "project-model" }, custom: { items: ["b"], threshold: 0.5 } },
  );
  const service = new ConfigService(repo, sections);
  const loaded = await service.load("/tmp/project");
  assert.deepEqual(loaded.sections.models, { provider: "openai", model: "project-model" });
  assert.deepEqual(loaded.sections.custom, { enabled: true, items: ["b"], threshold: 0.5 });
  assert.equal(repo.projectCwd, "/tmp/project");
  assert.equal(loaded.effective.version, 1);

  const updated = await service.update("project", "/tmp/project", (raw) => {
    raw.custom = { enabled: false };
  });
  assert.equal(updated.custom.enabled, false);
  assert.equal(repo.savedProject.version, 1);

  const report = await new ConfigService(
    new MemoryRepository({ version: 1 }, { version: 1, custom: { secret: "visible" }, extra: true }),
    sections,
  ).validate("/tmp/project");
  assert.equal(report.valid, false);
  assert.ok(report.issues.some((issue) => issue.scope === "project"));

  await assert.rejects(
    () => service.save("project", { version: 1 }, undefined),
    /Project configuration requires/,
  );
});

test("YamlConfigRepository reads valid YAML, rejects malformed YAML and writes atomically", async () => {
  const home = await mkdtemp(join(tmpdir(), "wa-config-test-"));
  try {
    const files = new NodeFileStore();
    const fakeEnv = env({ HOME: home, XDG_CONFIG_HOME: join(home, "config") });
    const repo = new YamlConfigRepository(files, fakeEnv);
    assert.equal(await repo.loadUser(), undefined);
    await mkdir(join(home, "config", "wa"), { recursive: true });
    const path = join(home, "config", "wa", USER_CONFIG_FILENAME);
    await writeFile(path, "version: 1\nmodels:\n  provider: openai\n");
    const loaded = await repo.loadUser();
    assert.equal(loaded.models.provider, "openai");
    await repo.saveUser({ version: 1, models: { provider: "anthropic" } });
    assert.match(await readFile(path, "utf8"), /provider: anthropic/);
    await writeFile(path, "version: [\n");
    await assert.rejects(() => repo.loadUser(), /not valid YAML/);

    const projectDir = join(home, "project");
    await repo.saveProject(projectDir, { version: 1, models: { provider: "codex" } });
    assert.equal(repo.projectPath(projectDir), join(projectDir, ".well-architected", "config.yaml"));
    assert.deepEqual(await repo.loadProject(projectDir), { version: 1, models: { provider: "codex" } });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});


test("ConfigService caches parsed snapshots by repository fingerprint and serializes writes", async () => {
  class FingerprintRepository extends MemoryRepository {
    constructor(value) {
      super(value);
      this.loads = 0;
      this.fingerprintValue = "v1";
    }
    async loadUser() { this.loads += 1; return this.value; }
    async fingerprint() { return this.fingerprintValue; }
  }
  const repo = new FingerprintRepository({ version: 1, models: { provider: "openai" } });
  const service = new ConfigService(repo, modelConfigSections());
  await service.load();
  await service.load();
  assert.equal(repo.loads, 1);
  repo.fingerprintValue = "v2";
  await service.load();
  assert.equal(repo.loads, 2);

  const home = await mkdtemp(join(tmpdir(), "wa-config-lock-"));
  try {
    const files = new NodeFileStore();
    const fakeEnv = env({ HOME: home, XDG_CONFIG_HOME: join(home, "config"), XDG_STATE_HOME: join(home, "state") });
    const yamlRepo = new YamlConfigRepository(files, fakeEnv, new SystemClock());
    const yamlService = new ConfigService(yamlRepo, modelConfigSections());
    await yamlService.save("user", { version: 1, models: { provider: "openai" } });
    await Promise.all([
      yamlService.update("user", undefined, (raw) => { raw.models = { ...raw.models, model: "locked-model" }; }),
      yamlService.update("user", undefined, (raw) => { raw.models = { ...raw.models, credentialEnv: "LOCKED_KEY" }; }),
    ]);
    const loaded = await yamlService.load();
    assert.equal(loaded.sections.models.provider, "openai");
    assert.equal(loaded.sections.models.model, "locked-model");
    assert.equal(loaded.sections.models.credentialEnv, "LOCKED_KEY");

    const project = join(home, "project");
    const nested = join(project, "packages", "app");
    await mkdir(nested, { recursive: true });
    await yamlService.save("project", { version: 1, models: { provider: "openai" } }, project);
    await Promise.all([
      yamlService.update("project", project, (raw) => { raw.models = { ...raw.models, model: "root-model" }; }),
      yamlService.update("project", nested, (raw) => { raw.models = { ...raw.models, credentialEnv: "NESTED_KEY" }; }),
    ]);
    const projectLoaded = await yamlService.load(nested);
    assert.equal(projectLoaded.sections.models.provider, "openai");
    assert.equal(projectLoaded.sections.models.model, "root-model");
    assert.equal(projectLoaded.sections.models.credentialEnv, "NESTED_KEY");
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("ModelConfigService applies user config and environment precedence", async () => {
  const repo = new MemoryRepository({
    version: 1,
    models: { provider: "openai", model: "user-model", credentialEnv: "USER_KEY" },
    pricing: { openai: { "user-model": { input: 1, output: 2 } } },
  });
  const service = new ModelConfigService(new ConfigService(repo, modelConfigSections()));
  const selected = await service.resolve({ model: "flag-model" }, env({ WA_MODEL: "env-model" }));
  assert.equal(selected.provider, "openai");
  assert.equal(selected.model, "flag-model");
  assert.equal(selected.keyEnv, "USER_KEY");
  assert.deepEqual(await service.pricing(), { openai: { "user-model": { input: 1, output: 2 } } });

  const projectRepo = new MemoryRepository(
    { version: 1, models: { provider: "openai" }, pricing: { openai: { "user-model": { input: 1, output: 2 } } } },
    { version: 1, models: { model: "project-model" }, pricing: { openai: { "project-model": { input: 3, output: 4 } } } },
  );
  const projectService = new ModelConfigService(new ConfigService(projectRepo, modelConfigSections()));
  const projectSelection = await projectService.resolve(undefined, env(), "/tmp/project");
  assert.equal(projectSelection.provider, "openai");
  assert.equal(projectSelection.model, "project-model");
  assert.deepEqual(await projectService.pricing("/tmp/project"), {
    openai: {
      "user-model": { input: 1, output: 2 },
      "project-model": { input: 3, output: 4 },
    },
  });
});
