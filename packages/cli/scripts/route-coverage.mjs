import { readFile } from "node:fs/promises";
import { SkillRouter } from "@well-architected/core";

const catalog = JSON.parse(await readFile(new URL("../../core/dist/skills/index.json", import.meta.url), "utf8"));
const router = new SkillRouter();
const misses = [];

for (const skill of catalog.skills) {
  const result = router.route(skill.name, catalog, 5);
  const names = result.candidates.map((match) => match.skill.name);
  if (!names.includes(skill.name)) {
    misses.push({ skill: skill.name, status: result.status, candidates: names });
  }
}

if (misses.length > 0) {
  console.error(JSON.stringify(misses, null, 2));
  process.exit(1);
}

console.log(`PASS: ${catalog.skills.length} skills route to themselves within the top 5`);
