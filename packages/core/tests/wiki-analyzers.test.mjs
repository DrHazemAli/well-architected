import assert from "node:assert/strict";
import { test } from "node:test";
import {
  analyzeFile,
  analyzeSourceFiles,
  analyzeCFile,
  analyzeVueFile,
  analyzePythonFile,
  analyzeJavaScriptFile,
  analyzeTypeScriptFile,
  analyzeJavaFile,
  analyzeKotlinFile,
  analyzePhpFile,
  analyzeLeanFile,
  analyzeZigFile,
  analyzeDartFile,
  analyzeGoFile,
  analyzeRustFile,
  analyzeScalaFile,
  analyzeRubyFile,
  languageForPath,
  normalizeLanguage,
  languageTag,
  resolveUpdateLanguage,
  pascalCase,
  vueComponentName,
} from "@well-architected/core";

function source(relativePath, content, language = languageForPath(relativePath) ?? "text") {
  const extensionIndex = relativePath.lastIndexOf(".");
  return {
    relative_path: relativePath,
    name: relativePath.split("/").pop() ?? relativePath,
    extension: extensionIndex >= 0 ? relativePath.slice(extensionIndex) : "",
    language,
    size: content.length,
    content,
  };
}

test("language detection, normalization tags and update-language rules", () => {
  assert.equal(languageForPath("src/App.tsx"), "typescript");
  assert.equal(languageForPath("src/main.cpp"), "cpp");
  assert.equal(languageForPath("src/lib.rs"), "rust");
  assert.equal(languageForPath("src/App.vue"), "vue");
  assert.equal(languageForPath("Dockerfile"), "dockerfile");
  assert.equal(normalizeLanguage("ja"), "Japanese");
  assert.equal(normalizeLanguage("JA"), "Japanese");
  assert.equal(normalizeLanguage("zh_CN"), "Chinese (Simplified)");
  assert.equal(normalizeLanguage("Klingon"), "Klingon");
  assert.equal(normalizeLanguage("en"), null);
  assert.equal(normalizeLanguage("English"), null);
  assert.equal(languageTag("Japanese"), "ja");
  assert.equal(languageTag("zh"), "zh-CN");
  assert.equal(languageTag("Klingon"), "en");
  assert.equal(resolveUpdateLanguage("Japanese", undefined), "Japanese");
  assert.equal(resolveUpdateLanguage(null, "es", false), "Spanish");
  assert.throws(() => resolveUpdateLanguage("Japanese", "vi"), /rerun without --update/);
  assert.throws(() => resolveUpdateLanguage(null, "ja"), /English/);
});

test("C and C++ pointer/reference declarators, export macros and calls", () => {
  const c = `typedef struct State State;
typedef long lua_Integer;
static State *current;
static State *find (int idx) { return current; }
const char *tostring (State *L, int idx) { find(idx); return 0; }
API lua_Integer len (State *L) { return (lua_Integer)tostring(L, 1); }
int (*pick (int k)) (int) { find(k); return 0; }
int CJSON_CDECL main(void) { find(1); return 0; }
typedef int Count;
Count two(void) { return 2; }
`;
  const result = analyzeCFile("lapi.c", c, "c");
  const names = new Map(result.nodes.map((node) => [node.id, node]));
  for (const id of ["lapi.c::find", "lapi.c::tostring", "lapi.c::len", "lapi.c::pick", "lapi.c::main", "lapi.c::two"]) {
    assert.equal(names.get(id)?.component_type, "function", id);
  }
  assert.equal(names.has("lapi.c::lua_Integer"), false);
  assert.equal(names.has("lapi.c::Count"), false);
  assert.ok(result.relationships.some((rel) => rel.caller.endsWith("::tostring") && rel.callee === "find"));
  assert.ok(result.relationships.some((rel) => rel.caller.endsWith("::len") && rel.callee === "tostring"));

  const cpp = `class Node {
public:
  Node &parent();
  const char *name() const;
};
Node &Node::parent() { return *this; }
const char *Node::name() const { parent(); return "n"; }
static Node **roots(int n) { return 0; }
API size_t count(Node *n) { roots(1); return 0; }
`;
  const cppResult = analyzeCFile("tree.cpp", cpp, "cpp");
  const ids = new Set(cppResult.nodes.map((node) => node.id));
  for (const id of ["tree.cpp::Node", "tree.cpp::Node.parent", "tree.cpp::Node.name", "tree.cpp::roots", "tree.cpp::count"]) assert.ok(ids.has(id), id);
  assert.equal([...ids].some((id) => id.endsWith("::size_t")), false);
  assert.ok(cppResult.relationships.some((rel) => rel.caller.endsWith("Node.name") && rel.callee.endsWith("Node.parent")));
});

test("constructors are components in every object-oriented analyzer", () => {
  const cases = [
    ["semver.js", analyzeJavaScriptFile, `function parse(v) { return v }\nclass SemVer {\n  constructor(version) { this.raw = parse(version) }\n  format() { return this.raw }\n}\n`, "javascript", "SemVer.constructor", "parse"],
    ["struct.ts", analyzeTypeScriptFile, `function check(x: number): number { return x }\nexport class Struct {\n  value: number\n  constructor(v: number) { this.value = check(v) }\n}\n`, "typescript", "Struct.constructor", "check"],
    ["color.rb", analyzeRubyFile, `def parse(x) x end\nclass Color\n  def initialize(x)\n    @v = parse(x)\n  end\nend\n`, "ruby", "Color.initialize", "parse"],
    ["A.java", analyzeJavaFile, `class A {\n  private int v;\n  A(int x) { v = parse(x); }\n  int parse(int x) { return x; }\n}\n`, "java", "A.A", "parse"],
    ["A.cs", analyzeFile, `class A {\n  int v;\n  public A(int x) { v = Parse(x); }\n  int Parse(int x) { return x; }\n}\n`, "csharp", "A.A", "Parse"],
    ["A.kt", analyzeKotlinFile, `class A(val x: Int) {\n  var v = 0\n  constructor(s: String) : this(s.length) { v = parse(x) }\n  fun parse(x: Int): Int = x\n}\n`, "kotlin", "A.constructor", "parse"],
    ["a.dart", analyzeDartFile, `class A {\n  int v;\n  A(int x) : v = 0 { v = parse(x); }\n  static int parse(x) => 0;\n}\n`, "dart", "A.A", "parse"],
  ];
  for (const [file, analyzer, text, language, ctor, callee] of cases) {
    const result = analyzer === analyzeFile
      ? analyzer(file, text, language, [source(file, text, language)])
      : analyzer(file, text);
    const node = result.nodes.find((item) => item.id === `${file}::${ctor}`);
    assert.ok(node, `${language} ${ctor}`);
    assert.ok(["method", "function"].includes(node.component_type), language);
    const callers = new Set(result.relationships
      .filter((rel) => (rel.callee.split(".").pop()?.split("::").pop() ?? "") === callee)
      .map((rel) => rel.caller));
    assert.ok(callers.has(`${file}::${ctor}`), `${language} caller`);
  }
});

test("Kotlin init blocks and Dart constructor variants", () => {
  const kotlin = analyzeKotlinFile("A.kt", `class A(val x: Int) {\n  var v = 0\n  init { v = parse(x) }\n  fun parse(x: Int): Int = x\n}\n`);
  assert.ok(kotlin.nodes.some((node) => node.id === "A.kt::A.init"));
  assert.ok(kotlin.relationships.some((rel) => rel.caller === "A.kt::A.init" && rel.callee.endsWith("parse")));

  const dart = analyzeDartFile("a.dart", `class A {\n  int v;\n  A(this.v);\n  const A.c(this.v);\n  factory A.redir(int x) = A;\n  factory A.of(int x) => A(x);\n}\n`);
  const names = new Set(dart.nodes.map((node) => node.name));
  assert.ok(names.has("A.of"));
  assert.ok(!["A.A", "A.c", "A.redir"].some((name) => names.has(name)));
});

test("Vue single-file component options, setup, template and import resolution", () => {
  const optionsSfc = `<template>
  <div class="list">
    <article-preview v-for="a in articles" :article="a" :key="a.slug" />
    <VPagination :pages="pages" @update="setPage" />
    <router-link to="/">home</router-link>
    <button @click="load()">{{ format(count) }}</button>
  </div>
</template>

<script>
import ArticlePreview from "./ArticlePreview";
import VPagination from "@/components/VPagination.vue";
import { fetchArticles as fetchAll } from "@/api/articles";
import { mapGetters } from "vuex";

function format(n) {
  return String(n);
}

export default {
  name: "RwvArticleList",
  components: { ArticlePreview, VPagination, GlobalWidget },
  computed: {
    ...mapGetters(["articles"]),
    pages() {
      return 3;
    },
  },
  watch: {
    type() {
      this.load();
    },
  },
  mounted() {
    this.load();
  },
  methods: {
    load() {
      fetchAll();
      format(1);
    },
    setPage: function (p) {
      this.page = p;
      this.load();
    },
  },
};
</script>

<style scoped>
.list { color: red; }
</style>
`;
  const setupSfc = `<script lang="ts">
export interface Props {
  title: string;
}
</script>

<script setup lang="ts">
import { computed } from "vue";
import TagList from "../components/TagList.vue";

const props = defineProps<Props>();
function shout(text: string): string {
  return text.toUpperCase();
}
const loud = computed(() => shout(props.title));
</script>

<template>
  <h1 @click="shout(props.title)">{{ loud }}</h1>
  <TagList />
</template>
`;
  const files = [
    source("src/components/ArticleList.vue", optionsSfc, "vue"),
    source("src/components/ArticlePreview.vue", `<template><p>{{ article.title }}</p></template>\n<script>\nexport default { props: ['article'] };\n</script>\n`, "vue"),
    source("src/components/VPagination.vue", `<template><nav /></template>\n`, "vue"),
    source("src/api/articles.js", `export function fetchArticles() {\n  return fetch('/api/articles');\n}\n`),
    source("src/views/Home.vue", setupSfc, "vue"),
    source("src/components/TagList.vue", `<template><ul /></template>\n`, "vue"),
  ];
  assert.equal(pascalCase("article-preview"), "ArticlePreview");
  assert.equal(vueComponentName("src/views/Settings/index.vue"), "Settings");

  const articleFile = files[0];
  const article = analyzeVueFile(articleFile.relative_path, articleFile.content, files);
  const byId = new Map(article.nodes.map((node) => [node.id, node]));
  const base = "src/components/ArticleList.vue::";
  const component = base + "ArticleList";
  assert.equal(byId.get(component)?.component_type, "class");
  assert.equal(byId.get(component)?.node_type, "component");
  assert.equal(byId.get(component)?.end_line, optionsSfc.split("\n").length - 1);
  for (const member of ["load", "setPage", "pages", "type", "mounted"]) {
    assert.equal(byId.get(`${base}ArticleList.${member}`)?.component_type, "method", member);
  }
  assert.equal(byId.has(`${base}ArticleList.articles`), false);
  const formatNode = byId.get(`${base}format`);
  assert.ok(formatNode);
  assert.ok(optionsSfc.split("\n")[formatNode.start_line - 1].startsWith("function format(n)"));
  const loadNode = byId.get(`${base}ArticleList.load`);
  assert.equal(optionsSfc.split("\n")[loadNode.start_line - 1].trim(), "load() {");
  assert.ok(loadNode.source_code.trimStart().startsWith("load() {"));
  const relations = new Map(article.relationships.map((rel) => [`${rel.caller}|${rel.callee}`, rel]));
  assert.equal(relations.get(`${component}|src/components/ArticlePreview.vue::ArticlePreview`)?.is_resolved, true);
  assert.ok(relations.has(`${component}|src/components/VPagination.vue::VPagination`));
  assert.ok(relations.has(`${component}|GlobalWidget`));
  assert.ok(!article.relationships.some((rel) => rel.callee === "RouterLink" || rel.callee === "mapGetters"));
  assert.ok(relations.has(`${component}|${base}ArticleList.setPage`));
  assert.ok(relations.has(`${component}|${base}ArticleList.load`));
  assert.ok(relations.has(`${component}|${base}format`));
  assert.ok(relations.has(`${component}|src/api/articles.js::fetchArticles`));
  assert.ok(relations.has(`${base}ArticleList.setPage|${base}ArticleList.load`));
  assert.ok(relations.has(`${base}ArticleList.type|${base}ArticleList.load`));
  assert.ok(relations.has(`${base}ArticleList.mounted|${base}ArticleList.load`));
  assert.ok(relations.has(`${base}ArticleList.load|${base}format`));
  assert.ok(relations.has(`${base}ArticleList.load|src/api/articles.js::fetchArticles`));

  const homeFile = files[4];
  const home = analyzeVueFile(homeFile.relative_path, homeFile.content, files);
  const homeById = new Map(home.nodes.map((node) => [node.id, node]));
  assert.ok(homeById.get("src/views/Home.vue::Home"));
  assert.ok(homeById.get("src/views/Home.vue::Props"));
  assert.equal(homeById.get("src/views/Home.vue::shout")?.language, "typescript");
  assert.ok(setupSfc.split("\n")[homeById.get("src/views/Home.vue::shout").start_line - 1].startsWith("function shout"));
  assert.ok(home.relationships.some((rel) => rel.caller === "src/views/Home.vue::Home" && rel.callee === "src/views/Home.vue::shout"));
  assert.ok(home.relationships.some((rel) => rel.caller === "src/views/Home.vue::Home" && rel.callee === "src/components/TagList.vue::TagList"));

  const noScript = analyzeVueFile("src/components/VPagination.vue", `<template><nav /></template>\n`, files);
  assert.deepEqual(noScript.nodes.map((node) => node.id), ["src/components/VPagination.vue::VPagination"]);
  assert.equal(noScript.relationships.length, 0);
  const broken = analyzeVueFile("Broken.vue", "<template><div></template>\n<script>export default {", []);
  assert.ok(broken.nodes.some((node) => node.id === "Broken.vue::Broken"));

  const graph = analyzeSourceFiles(files, files);
  const components = Object.fromEntries(graph.nodes.map((node) => [node.id, node]));
  const listDeps = components["src/components/ArticleList.vue::ArticleList"].depends_on;
  assert.ok(listDeps.includes("src/components/ArticlePreview.vue::ArticlePreview"));
  assert.ok(listDeps.includes("src/components/VPagination.vue::VPagination"));
  assert.ok(listDeps.includes("src/api/articles.js::fetchArticles"));
  assert.ok(components["src/views/Home.vue::Home"].depends_on.includes("src/components/TagList.vue::TagList"));
});

test("Python docstrings, nested classes/functions, super and import resolution", () => {
  const text = `"""Module doc with fake() call."""
import os
from helper import helper as h
from .util import thing

class Base:
    """Base docs."""
    def ping(self):
        return 1

class Child(Base):
    """Child class.

    More details.
    """
    def __init__(self, x: int = 1):
        """
        Init doc.
        """
        self.x = x
        self.ping()
        helper(1)
        h(2)

    def run(self):
        local_var = Base()
        return local_var.ping() + super().ping() + thing()

    class Inner:
        def inner_method(self):
            return self

def helper(v):
    """Helper docs."""
    def nested():
        return inner_call()
    nested()
    return v

async def fetch():
    return Child().run()
`;
  const files = [
    source("pkg/app.py", text),
    source("helper.py", "def helper(v):\n    return v\n"),
    source("pkg/util.py", "def thing():\n    return 1\n"),
  ];
  const result = analyzePythonFile("pkg/app.py", text);
  const byId = new Map(result.nodes.map((node) => [node.id, node]));
  assert.equal(byId.get("pkg/app.py::Base.ping")?.component_type, "method");
  assert.equal(byId.get("pkg/app.py::Child.__init__")?.docstring, "Init doc.");
  assert.equal(byId.get("pkg/app.py::Base")?.docstring, "Base docs.");
  assert.equal(byId.get("pkg/app.py::Child.Inner.inner_method")?.component_type, "method");
  assert.equal(byId.get("pkg/app.py::helper")?.docstring, "Helper docs.");
  assert.equal(byId.has("pkg/app.py::helper.nested"), false);
  assert.ok(result.relationships.some((rel) => rel.caller === "pkg/app.py::Child.__init__" && rel.callee === "pkg/app.py::Base.ping"));
  assert.ok(result.relationships.some((rel) => rel.caller === "pkg/app.py::Child.run" && rel.callee === "pkg/app.py::Base.ping"));
  assert.ok(result.relationships.some((rel) => rel.caller === "pkg/app.py::Child" && rel.callee === "pkg/app.py::Base"));
  assert.ok(!result.relationships.some((rel) => rel.callee === "fake"));
  assert.ok(result.relationships.some((rel) => rel.caller === "pkg/app.py::helper" && rel.callee === "inner_call" && !rel.is_resolved));
  const resolved = analyzeSourceFiles(files, files);
  const components = Object.fromEntries(resolved.nodes.map((node) => [node.id, node]));
  assert.ok(components["pkg/app.py::Child.run"].depends_on.includes("pkg/util.py::thing"));
  assert.ok(components["pkg/app.py::Child"].depends_on.includes("pkg/app.py::Base"));
});

test("JavaScript/TypeScript nested classes, arrows and imports", () => {
  const js = `import { helper as h } from "./helper.js";
export function parse(value) {
  const inner = (x) => x + 1;
  return inner(value);
}
export class Store {
  value = 0;
  handler = (event) => {
    this.save(event);
  };
  constructor(initial) {
    this.value = initial;
  }
  save(v) {
    return h(v);
  }
}
`;
  const helper = source("helper.js", "export function helper(x) { return x; }\n");
  const analyzed = analyzeSourceFiles([source("store.js", js), helper], [source("store.js", js), helper]);
  const nodes = new Map(analyzed.nodes.map((node) => [node.id, node]));
  for (const id of ["store.js::parse", "store.js::Store", "store.js::Store.constructor", "store.js::Store.save", "store.js::Store.handler"]) {
    assert.ok(nodes.has(id), id);
  }
  assert.ok(analyzed.relationships.some((rel) => rel.caller === "store.js::Store.handler" && rel.callee === "store.js::Store.save"));
  assert.ok(analyzed.relationships.some((rel) => rel.caller === "store.js::Store.save" && rel.callee === "helper.js::helper"));

  const ts = `export interface Props { title: string }
type ID = string;
enum Color { Red, Blue }
export class Widget<T> implements Props {
  title: string;
  private items: T[] = [];
  constructor(title: string) { this.title = title; }
  run(value: T): void { this.consume(value); }
  consume(value: T): void { void value; }
}
`;
  const tsResult = analyzeTypeScriptFile("widget.ts", ts);
  const tsIds = new Set(tsResult.nodes.map((node) => node.id));
  for (const id of ["widget.ts::Props", "widget.ts::ID", "widget.ts::Color", "widget.ts::Widget", "widget.ts::Widget.constructor", "widget.ts::Widget.run", "widget.ts::Widget.consume"]) {
    assert.ok(tsIds.has(id), id);
  }
});

test("Java, C#, Kotlin and PHP member/type resolution", () => {
  const java = analyzeJavaFile("A.java", `package p;
abstract class Base { void ping() {} }
class A extends Base {
  private Helper helper;
  A(int x) { helper = new Helper(); helper.run(); this.parse(x); }
  int parse(int x) { return x; }
  void run() { Base b = new Base(); b.ping(); }
}
class Helper { void run() {} }
`);
  assert.ok(java.relationships.some((rel) => rel.caller === "A.java::A.A" && rel.callee === "A.java::Helper.run"));
  assert.ok(java.relationships.some((rel) => rel.caller === "A.java::A.A" && rel.callee === "A.java::A.parse"));
  assert.ok(java.relationships.some((rel) => rel.caller === "A.java::A.run" && rel.callee === "A.java::Base.ping"));
  assert.ok(java.relationships.some((rel) => rel.caller === "A.java::A" && rel.callee === "A.java::Base"));

  const cs = analyzeFile("A.cs", `namespace Demo {
public class A : Base {
  private Helper helper;
  public A(int x) { helper = new Helper(); helper.Run(); }
  int Parse(int x) { return x; }
  public void Go() { this.Parse(1); }
}
public class Base { public virtual void Ping() {} }
public class Helper { public void Run() {} }
public record Person(string Name, int Age);
}`, "csharp");
  const csIds = new Set(cs.nodes.map((node) => node.id));
  for (const id of ["A.cs::A", "A.cs::A.A", "A.cs::A.Parse", "A.cs::Person", "A.cs::Helper.Run"]) assert.ok(csIds.has(id), id);
  assert.ok(cs.relationships.some((rel) => rel.caller === "A.cs::A.A" && rel.callee === "A.cs::Helper.Run"));
  assert.ok(cs.relationships.some((rel) => rel.caller === "A.cs::A.Go" && rel.callee === "A.cs::A.Parse"));

  const kotlin = analyzeKotlinFile("A.kt", `interface I { fun go(): Int }
data class User(val name: String) : I {
  override fun go(): Int = helper(name)
}
fun helper(s: String): String = s
fun main() { helper("x"); User("a") }
`);
  assert.ok(kotlin.relationships.some((rel) => rel.caller === "A.kt::User.go" && rel.callee === "A.kt::helper"));
  assert.ok(kotlin.relationships.some((rel) => rel.caller === "A.kt::main" && rel.callee === "A.kt::helper"));

  const php = analyzePhpFile("src/Service.php", `<?php
namespace App;
use Foo\\Bar as Baz;
class Service extends Base {
  private Baz $dep;
  public function __construct(private readonly Helper $helper, Baz $baz) {
    $this->run();
    helper();
  }
  public function run(): int { return 1; }
}
abstract class Base {}
function helper() {}
function top() { $s = new Service(new Helper()); $s->run(); }
`);
  const phpById = new Map(php.nodes.map((node) => [node.id, node]));
  assert.equal(phpById.get("src/Service.php::Service.__construct")?.component_type, "method");
  assert.deepEqual(phpById.get("src/Service.php::Service.__construct")?.parameters, ["Helper $helper", "Baz $baz"]);
  assert.ok(php.relationships.some((rel) => rel.caller === "src/Service.php::Service.__construct" && rel.callee === "src/Service.php::Service.run"));
  assert.ok(php.relationships.some((rel) => rel.caller === "src/Service.php::top" && rel.callee === "src/Service.php::Service.run"));
  assert.ok(php.relationships.some((rel) => rel.caller === "src/Service.php::Service" && rel.callee === "src/Service.php::Base"));
});

test("Go, Rust, Scala, Ruby, Dart, Zig and Lean analyzers produce nodes and call edges", () => {
  const go = analyzeGoFile("buf.go", `package buf
type Buffer struct { data []byte }
func (b *Buffer) Push(x byte) { b.grow() }
func (b *Buffer) grow() {}
func NewBuffer() *Buffer { b := &Buffer{}; b.Push(1); return b }
`);
  assert.ok(go.nodes.some((node) => node.id === "buf.go::Buffer.Push"));
  assert.ok(go.nodes.some((node) => node.id === "buf.go::NewBuffer"));

  const rust = analyzeRustFile("buf.rs", `pub struct Buffer { data: Vec<u8> }
pub trait Flushable {
  fn flush(&mut self);
}
impl Flushable for Buffer {
  fn flush(&mut self) { helper(); }
}
impl Buffer {
  pub fn new() -> Self { Self { data: Vec::new() } }
}
pub fn helper() {}
`);
  assert.ok(rust.nodes.some((node) => node.id === "buf.rs::Buffer"));
  assert.ok(rust.nodes.some((node) => node.id === "buf.rs::Buffer.flush"));

  const scala = analyzeScalaFile("buf.scala", `trait Flushable {
  def flush(): Unit
}
class Buffer extends Flushable {
  def push(x: Int): Unit = validate(x)
  def validate(x: Int): Unit = ()
}
object Buffer {
  def apply(): Buffer = new Buffer()
}
`);
  assert.ok(scala.nodes.some((node) => node.id === "buf.scala::Buffer.push"));
  assert.ok(scala.nodes.some((node) => node.id === "buf.scala::Buffer$.apply"));

  const ruby = analyzeRubyFile("color.rb", `class Color\n  def initialize(x)\n    @v = parse(x)\n  end\n  def parse(x) x end\nend\n`);
  assert.ok(ruby.nodes.some((node) => node.id === "color.rb::Color.initialize"));
  assert.ok(ruby.relationships.some((rel) => rel.caller === "color.rb::Color.initialize" && rel.callee.includes("parse")));

  const dart = analyzeDartFile("counter.dart", `class Counter extends ChangeNotifier {
  int value = 0;
  void increment() { value++; notify(); }
}
`);
  assert.ok(dart.nodes.some((node) => node.id === "counter.dart::Counter"));

  const zig = analyzeZigFile("geo.zig", `pub const Point = struct {
    x: i32,
    pub fn init(x: i32) Point { return .{ .x = x }; }
};
pub fn main() void { const p = Point.init(1); _ = p; }
`, []);
  assert.ok(zig.nodes.some((node) => node.id === "geo.zig::Point.init"));
  assert.ok(zig.relationships.some((rel) => rel.caller === "geo.zig::main" && rel.callee === "geo.zig::Point.init"));

  const lean = analyzeLeanFile("src/Geo/Point.lean", `/-- A point. -/
structure Point where
  x : Nat
def Point.add (p q : Point) : Point := p
namespace Geo
def use (p : Point) : Point := Point.add p p
end Geo
`);
  assert.ok(lean.nodes.some((node) => node.id === "src/Geo/Point.lean::Point"));
  assert.ok(lean.nodes.some((node) => node.id === "src/Geo/Point.lean::Point.add"));
});
