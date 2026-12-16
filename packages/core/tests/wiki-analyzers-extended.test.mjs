import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DartPackageResolver,
  analyzeDartFile,
  analyzeFile,
  analyzeGoFile,
  analyzeJavaFile,
  analyzeLeanFile,
  analyzePhpFile,
  analyzeRubyFile,
  analyzeRustFile,
  analyzeScalaFile,
  analyzeSourceFiles,
  analyzeZigFile,
  blankDartNullAwareElements,
  buildDartScopes,
  dartProviderAliasCandidates,
  classifyDartClass,
  classifyTopLevelDartInitializer,
  languageForPath,
  maskLeanSource,
  normalizeLeanReference,
  parseDartDirectives,
  scanLeanHeaders,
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

function analyzeFiles(entries) {
  const list = Array.isArray(entries) ? entries : Object.entries(entries);
  const files = list.map(([rel, content]) => source(rel, content));
  const result = analyzeSourceFiles(files, files);
  return {
    nodes: result.nodes,
    relationships: result.relationships,
    components: Object.fromEntries(result.nodes.map((node) => [node.id, node])),
    edgeSet: new Set(result.relationships.map((rel) => `${rel.caller}->${rel.callee}`)),
  };
}

test("Dart Flutter widget, state, Riverpod and router analysis", () => {
  assert.equal(classifyDartClass("StatelessWidget", new Set()), "widget");
  assert.equal(classifyDartClass("ConsumerStatefulWidget", new Set()), "widget");
  assert.equal(classifyDartClass("CarCard", new Set(["CarCard"])), "widget");
  assert.equal(classifyDartClass("State", new Set()), "state");
  assert.equal(classifyDartClass("ConsumerState", new Set()), "state");
  assert.equal(classifyDartClass("Notifier", new Set()), "notifier");
  assert.equal(classifyDartClass("_$Counter", new Set()), null);
  assert.equal(classifyDartClass("Bloc", new Set()), "bloc");
  assert.equal(classifyDartClass("HydratedCubit", new Set()), "cubit");
  assert.equal(classifyDartClass("Repo", new Set()), null);
  assert.equal(classifyDartClass(null, new Set()), null);
  assert.equal(classifyTopLevelDartInitializer(" FutureProvider<Car>((ref) => 1)"), "provider");
  assert.equal(classifyTopLevelDartInitializer(" StateProvider.autoDispose((ref) => 0)"), "provider");
  assert.equal(classifyTopLevelDartInitializer(" GoRouter(routes: [])"), "router");
  assert.equal(classifyTopLevelDartInitializer(" 'hi'"), null);
  assert.equal(classifyTopLevelDartInitializer(" AuthProvider()"), null);
  assert.deepEqual(dartProviderAliasCandidates("cartProvider"), ["cart", "Cart", "CartNotifier"]);
  assert.deepEqual(dartProviderAliasCandidates("Provider"), []);
  assert.deepEqual(dartProviderAliasCandidates("cart"), []);

  const app = `import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

final carProvider = FutureProvider<Car>((ref) => ref.watch(repoProvider).fetch());
final counterProvider = NotifierProvider<CounterNotifier, int>(CounterNotifier.new);
final router = GoRouter(routes: [
  GoRoute(path: '/', builder: (c, s) => const HomePage()),
  GoRoute(path: '/settings', builder: (c, s) => SettingsPage()),
]);
final greeting = 'hi';

class CounterNotifier extends Notifier<int> {
  @override
  int build() => 0;
}

class HomePage extends ConsumerWidget {
  const HomePage({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final car = ref.watch(carProvider);
    final n = ref.watch(counterProvider.notifier);
    return Scaffold(
      body: Column(children: [CarCard(car: car), BatteryGauge.small(), _buildFooter()]),
    );
  }

  Widget _buildFooter() => const Footer();
}

class CarCard extends StatelessWidget {
  Widget build(BuildContext context) => Text('car');
}

class Counter extends StatefulWidget {
  @override
  State<Counter> createState() => _CounterState();
}

class _CounterState extends State<Counter> {
  @override
  Widget build(BuildContext context) => CarCard();
}

class FancyCard extends CarCard {}
`;
  const result = analyzeDartFile("lib/app.dart", app);
  const byName = Object.fromEntries(result.nodes.map((node) => [node.name, node]));
  const types = Object.fromEntries(result.nodes.map((node) => [node.name, [node.component_type, node.node_type]]));
  assert.deepEqual(types.HomePage, ["class", "widget"]);
  assert.deepEqual(types.CarCard, ["class", "widget"]);
  assert.deepEqual(types.FancyCard, ["class", "widget"]);
  assert.deepEqual(types.Counter, ["class", "widget"]);
  assert.deepEqual(types._CounterState, ["class", "state"]);
  assert.deepEqual(types.CounterNotifier, ["class", "notifier"]);
  assert.deepEqual(types.carProvider, ["function", "provider"]);
  assert.deepEqual(types.counterProvider, ["function", "provider"]);
  assert.deepEqual(types.router, ["function", "router"]);
  assert.equal("greeting" in types, false);
  assert.equal(byName.HomePage.display_name, "widget HomePage");
  const edges = new Set(result.relationships.map((rel) => `${rel.caller.split("::").pop()}->${rel.callee.split("::").pop()}`));
  for (const child of ["CarCard", "BatteryGauge", "Footer", "Scaffold", "Column"]) {
    assert.ok(edges.has(`HomePage->${child}`), `lifted HomePage -> ${child}`);
  }
  assert.ok(edges.has("HomePage.build->CarCard"));
  assert.ok(edges.has("Counter->_CounterState"));
  assert.ok(edges.has("_CounterState->Counter"));
  assert.ok(edges.has("_CounterState->CarCard"));
  assert.ok(edges.has("HomePage.build->carProvider"));
  assert.ok(edges.has("HomePage.build->counterProvider"));
  assert.ok(edges.has("carProvider->repoProvider"));
  assert.ok(edges.has("carProvider->Car"));
  assert.ok(edges.has("counterProvider->CounterNotifier"));
  assert.ok(edges.has("router->HomePage"));
  assert.ok(edges.has("router->SettingsPage"));
  const callees = new Set(result.relationships.map((rel) => rel.callee.split("::").pop()));
  assert.equal(callees.has("ref.watch"), false);
  assert.equal(callees.has("watch"), false);
});

test("Dart Riverpod codegen aliases, imports, parts, exports and null-aware collection elements", () => {
  const state = `import 'package:riverpod_annotation/riverpod_annotation.dart';
part 'state.g.dart';
@riverpod
class Counter extends _$Counter {
  @override
  int build() => 0;
}
@riverpod
class CartNotifier extends _$CartNotifier {
  int build() => 0;
}
@Riverpod(keepAlive: true)
Future<int> total(Ref ref) async => 1;
Future<int> notAProvider() async => 1;
class Cart extends ChangeNotifier {}
class AppDatabase extends _$AppDatabase {}
`;
  const view = `import 'state.dart';
class View extends ConsumerWidget {
  Widget build(BuildContext context, WidgetRef ref) {
    ref.watch(counterProvider);
    ref.watch(totalProvider);
    ref.watch(cartProvider);
    ref.read(cartNotifierProvider);
    ref.watch(notAProviderProvider);
    ref.watch(appDatabaseProvider);
    return const Placeholder();
  }
}
`;
  const riverpod = analyzeFiles([["lib/state.dart", state], ["lib/view.dart", view]]);
  assert.equal(riverpod.components["lib/state.dart::Counter"].node_type, "riverpod notifier");
  assert.equal(riverpod.components["lib/state.dart::total"].node_type, "riverpod provider");
  const deps = riverpod.components["lib/view.dart::View.build"].depends_on;
  for (const want of ["lib/state.dart::Counter", "lib/state.dart::total", "lib/state.dart::CartNotifier"]) assert.ok(deps.includes(want), want);
  assert.equal(deps.includes("lib/state.dart::notAProvider"), false);
  assert.equal(deps.includes("lib/state.dart::AppDatabase"), false);
  assert.equal(deps.includes("lib/state.dart::Cart"), false);
  assert.equal(riverpod.components["lib/state.dart::AppDatabase"].node_type, "class");

  // Directives and package resolution.
  const directives = parseDartDirectives(
    "import 'package:flutter/material.dart';\nimport 'package:demo/models/car.dart' as car show Car;\nimport '../services/api.dart' hide Foo;\nexport 'src/widgets.dart';\npart 'home.g.dart';\n",
  );
  assert.deepEqual(directives.map((d) => [d.kind, d.uri, d.prefix ?? null, d.line]), [
    ["import", "package:flutter/material.dart", null, 1],
    ["import", "package:demo/models/car.dart", "car", 2],
    ["import", "../services/api.dart", null, 3],
    ["export", "src/widgets.dart", null, 4],
    ["part", "home.g.dart", null, 5],
  ]);
  assert.deepEqual(parseDartDirectives("part of 'home.dart';\n"), [{ kind: "part_of", uri: "home.dart", line: 1 }]);
  assert.deepEqual(parseDartDirectives("part of my.lib;\n"), [{ kind: "part_of", uri: null, line: 1 }]);

  const resolver = DartPackageResolver.fromFiles([
    { relative_path: "pubspec.yaml", content: "name: demo\nversion: 1.0.0\n" },
    { relative_path: "packages/core/pubspec.yaml", content: "name: 'core'\n" },
  ]);
  assert.deepEqual(resolver.packages, { demo: "", core: "packages/core" });
  assert.equal(resolver.resolve("package:demo/models/car.dart", "lib/a/home.dart"), "lib/models/car.dart");
  assert.equal(resolver.resolve("package:core/src/util.dart", "lib/main.dart"), "packages/core/lib/src/util.dart");
  assert.equal(resolver.resolve("../b/x.dart", "lib/a/home.dart"), "lib/b/x.dart");
  assert.equal(resolver.resolve("x.dart", "lib/a/home.dart"), "lib/a/x.dart");
  assert.equal(resolver.resolve("package:flutter/material.dart", "lib/a/home.dart"), null);
  assert.equal(resolver.resolve("dart:async", "lib/a/home.dart"), null);
  assert.equal(resolver.resolve("../../../escape.dart", "lib/a/home.dart"), null);
  assert.equal(resolver.resolve(null, "lib/a/home.dart"), null);

  const scopes = buildDartScopes({
    "lib/home.dart": [{ kind: "import", uri: "package:demo/barrel.dart" }, { kind: "part", uri: "home_part.dart" }],
    "lib/home_part.dart": [{ kind: "part_of", uri: "home.dart" }],
    "lib/barrel.dart": [{ kind: "export", uri: "src/card.dart" }],
    "lib/src/card.dart": [{ kind: "export", uri: "deep.dart" }],
    "lib/src/deep.dart": [],
    "lib/other.dart": [],
  }, new DartPackageResolver({ demo: "" }), new Set(["lib/home.dart", "lib/home_part.dart", "lib/barrel.dart", "lib/src/card.dart", "lib/src/deep.dart", "lib/other.dart"]));
  const expectedHome = ["lib/barrel.dart", "lib/home.dart", "lib/home_part.dart", "lib/src/card.dart", "lib/src/deep.dart"];
  assert.deepEqual([...scopes.visible["lib/home.dart"]].sort(), expectedHome);
  assert.deepEqual([...scopes.visible["lib/home_part.dart"]].sort(), expectedHome);
  assert.deepEqual([...scopes.library_members["lib/home_part.dart"]].sort(), ["lib/home.dart", "lib/home_part.dart"]);
  assert.deepEqual([...scopes.visible["lib/other.dart"]], ["lib/other.dart"]);
  const cycle = buildDartScopes({
    "a.dart": [{ kind: "import", uri: "b.dart" }],
    "b.dart": [{ kind: "export", uri: "c.dart" }],
    "c.dart": [{ kind: "export", uri: "b.dart" }],
  }, new DartPackageResolver({}), new Set(["a.dart", "b.dart", "c.dart"]));
  assert.deepEqual([...cycle.visible["a.dart"]].sort(), ["a.dart", "b.dart", "c.dart"]);
  const missingPart = buildDartScopes({ "lib/home.dart": [{ kind: "part", uri: "home.g.dart" }] }, new DartPackageResolver({ demo: "" }), new Set(["lib/home.dart"]));
  assert.deepEqual([...missingPart.visible["lib/home.dart"]], ["lib/home.dart"]);
  const partFallback = buildDartScopes({
    "lib/lib.dart": [],
    "lib/extra.dart": [{ kind: "part_of", uri: "lib.dart" }],
  }, new DartPackageResolver({}), new Set(["lib/lib.dart", "lib/extra.dart"]));
  assert.deepEqual([...partFallback.library_members["lib/extra.dart"]].sort(), ["lib/extra.dart", "lib/lib.dart"]);
  assert.deepEqual([...partFallback.visible["lib/lib.dart"]].sort(), ["lib/extra.dart", "lib/lib.dart"]);

  // Cross-file binding semantics.
  const barrel = analyzeFiles({
    "pubspec.yaml": "name: demo\n",
    "lib/src/card.dart": "class InfoCard {}\n",
    "lib/other/card.dart": "class InfoCard {}\n",
    "lib/barrel.dart": "export 'src/card.dart';\n",
    "lib/main.dart": "import 'barrel.dart';\nclass Page {\n  void show() { InfoCard(); }\n}\n",
  });
  assert.ok(barrel.components["lib/main.dart::Page.show"].depends_on.includes("lib/src/card.dart::InfoCard"));
  assert.equal(barrel.components["lib/main.dart::Page.show"].depends_on.includes("lib/other/card.dart::InfoCard"), false);

  const privateNames = analyzeFiles({
    "pubspec.yaml": "name: demo\n",
    "lib/c/lib.dart": "part 'part.dart';\nclass X {\n  void f() { _helper(); }\n}\n",
    "lib/c/part.dart": "part of 'lib.dart';\nvoid _helper() {}\nvoid _onlyInC() {}\n",
    "lib/d/z.dart": "void _helper() {}\nclass Z {\n  void g() { _helper(); _onlyInC(); }\n}\n",
  });
  assert.deepEqual(privateNames.components["lib/c/lib.dart::X.f"].depends_on, ["lib/c/part.dart::_helper"]);
  assert.deepEqual(privateNames.components["lib/d/z.dart::Z.g"].depends_on, ["lib/d/z.dart::_helper"]);

  const dotted = analyzeFiles({
    "pubspec.yaml": "name: demo\n",
    "lib/api.dart": "class ApiClient {\n  void get() {}\n}\n",
    "lib/other_api.dart": "class Other {\n  void get() {}\n}\n",
    "lib/repo.dart": "import 'api.dart';\nclass Repo {\n  final ApiClient api;\n  Repo(this.api);\n  void load() { api.get(); api.post(); }\n}\n",
  });
  const dottedDeps = dotted.components["lib/repo.dart::Repo.load"].depends_on;
  assert.ok(dottedDeps.includes("lib/api.dart::ApiClient.get"));
  assert.ok(dottedDeps.includes("lib/api.dart::ApiClient"));
  assert.equal(dottedDeps.includes("lib/other_api.dart::Other.get"), false);

  const mixin = analyzeFiles({
    "pubspec.yaml": "name: demo\n",
    "lib/log.dart": "mixin Loggable {\n  void log(String m) {}\n}\n",
    "lib/svc.dart": "import 'log.dart';\nclass Svc with Loggable {\n  void run() { log('x'); }\n}\n",
  });
  assert.ok(mixin.components["lib/svc.dart::Svc.run"].depends_on.includes("lib/log.dart::Loggable.log"));
  assert.ok(mixin.components["lib/svc.dart::Svc"].depends_on.includes("lib/log.dart::Loggable"));

  // Null-aware collection elements.
  for (const [input, expected] of [["['a', ?b]", "['a',  b]"], ["{'pin': ?pin}", "{'pin':  pin}"], ["{?x, ?f(y)}", "{ x,  f(y)}"]]) {
    const blanked = blankDartNullAwareElements(input);
    assert.equal(blanked, expected);
    assert.equal(blanked.length, input.length);
  }
  for (const unchanged of ["a ? b : c", "a ?b : c", "String? s", "List<int?> xs", "x?.y", "a ?? b", "a ??= b", "x?[0]", "{'a': c ? d : e}", "{'a': c ?d : e}"]) {
    const blanked = blankDartNullAwareElements(unchanged);
    assert.equal(blanked, unchanged);
    assert.equal(blanked.length, unchanged.length);
  }
  const nullAware = analyzeFiles({
    "pubspec.yaml": "name: demo\n",
    "lib/null.dart": "class Repo {\n  Future<void> save(String? body, bool? done, String? section) async {\n    helper();\n    final payload = <String, Object?>{\n      'body': ?body,\n      'done': ?done,\n      'list': [?body],\n    };\n    print(payload);\n  }\n}\nclass After { void run() { helper(); } }\nvoid helper() {}\n",
  });
  const names = new Set(nullAware.nodes.map((node) => node.name));
  for (const name of ["Repo", "Repo.save", "After", "After.run"]) assert.ok(names.has(name), name);
  assert.ok(nullAware.relationships.some((rel) => rel.caller.endsWith("Repo.save") && rel.callee.endsWith("::helper")));

  // Extension methods on known vs core types (single-file analyzer output).
  const extensions = analyzeDartFile("lib/ext.dart", "class Api {}\nextension X on Api {\n  void g() { get(); helperFn(); }\n}\n");
  const extCalls = extensions.relationships.filter((rel) => rel.caller === "lib/ext.dart::X.g").map((rel) => rel.callee);
  assert.ok(extCalls.includes("get"));
  assert.ok(extCalls.includes("helperFn"));
  assert.ok(extCalls.includes("Api.get"));
  const coreExtension = analyzeDartFile("lib/core_ext.dart", "extension on String {\n  String s() => trim();\n}\n");
  assert.equal(coreExtension.relationships.some((rel) => rel.caller === "lib/core_ext.dart::extension_on_String.s"), false);
});

test("Go analyzer parity: types, docs, edges and cross-file package resolution", () => {
  const buffer = `package buf

import "fmt"

// Buffer holds events before flushing them.
type Buffer struct {
    Logger
    flusher Flusher
    kind Kind
    events []Event
}

// Flusher flushes buffers.
type Flusher interface {
    Flush() error
}

type Signal struct {
    event Event
    kind Kind
    ch chan Event
}

type Kind string
type Handler func(Event) error
type Event struct { id int }

func (k Kind) Label() string { return string(k) }

// Logger logs.
type Logger struct{}
// Warn logs message.
func (l *Logger) Warn(message string) {}

func (b *Buffer) Push(event Event) {
    b.validate()
    b.Logger.Warn("pushed")
    b.kind.Label()
    b.flusher.Flush()
    record(&event)
}

func (b *Buffer) validate() {}

func record(event *Event) {}

func NewLogger() *Logger { return &Logger{} }

func NewBuffer(e Event) *Buffer {
    l := NewLogger()
    _ = l
    return &Buffer{}
}
`;
  const result = analyzeGoFile("buffer.go", buffer);
  const byName = Object.fromEntries(result.nodes.map((node) => [node.name, node]));
  const edges = new Set(result.relationships.map((rel) => `${rel.caller}->${rel.callee}`));
  assert.equal(byName.Buffer.component_type, "struct");
  assert.equal(byName.Flusher.component_type, "interface");
  assert.equal(byName.Kind.component_type, "class");
  assert.equal(byName.Kind.node_type, "type");
  assert.equal(byName.Handler.node_type, "type");
  assert.equal(byName.Signal.component_type, "struct");
  assert.equal(byName["Buffer.Push"].component_type, "method");
  assert.equal(byName["Buffer.Push"].class_name, "Buffer");
  assert.equal(byName["Kind.Label"].class_name, "Kind");
  assert.equal(byName["Flusher.Flush"].component_type, "method");
  assert.equal(byName.Buffer.id, "buffer.go::Buffer");
  assert.equal(byName.Buffer.docstring, "// Buffer holds events before flushing them.");
  assert.equal(byName.Event.has_docstring, false);
  assert.deepEqual(byName["Logger.Warn"].parameters, ["message string"]);
  assert.deepEqual(byName.Buffer.base_classes, ["Logger"]);
  for (const edge of [
    ["buffer.go::Buffer", "buffer.go::Logger"],
    ["buffer.go::Buffer", "buffer.go::Event"],
    ["buffer.go::Buffer", "buffer.go::Flusher"],
    ["buffer.go::Signal", "buffer.go::Event"],
    ["buffer.go::Signal", "buffer.go::Kind"],
    ["buffer.go::Handler", "buffer.go::Event"],
    ["buffer.go::NewLogger", "buffer.go::Logger"],
    ["buffer.go::NewBuffer", "buffer.go::Buffer"],
    ["buffer.go::NewBuffer", "buffer.go::NewLogger"],
    ["buffer.go::Buffer.Push", "buffer.go::Buffer.validate"],
    ["buffer.go::Buffer.Push", "buffer.go::Logger.Warn"],
    ["buffer.go::Buffer.Push", "buffer.go::Kind.Label"],
    ["buffer.go::Buffer.Push", "buffer.go::Flusher.Flush"],
    ["buffer.go::Buffer.Push", "buffer.go::record"],
    ["buffer.go::record", "buffer.go::Event"],
  ]) assert.ok(edges.has(edge.join("->")), edge.join("->"));
  const callees = new Set(result.relationships.map((rel) => rel.callee));
  assert.equal(callees.has("fmt.Println"), false);
  assert.equal(callees.has("Println"), false);

  const repo = analyzeFiles({
    "go.mod": "module github.com/acme/shop\n\ngo 1.22\n",
    "store/store.go": "package store\n\ntype Config struct { Name string }\n\ntype Store struct { cfg Config }\n\nfunc Open(cfg Config) *Store { return &Store{cfg: cfg} }\n\nfunc (s *Store) Save(key string) error { return nil }\n\nfunc (s *Store) Load(key string) string { return key }\n",
    "cart/cart.go": "package cart\n\nimport (\n\t\"fmt\"\n\n\tdb \"github.com/acme/shop/store\"\n)\n\ntype Base struct{}\n\nfunc (Base) Describe() string { return describe() }\n\ntype Cart struct {\n\tBase\n\tstore *db.Store\n\tlines []Line\n}\n\ntype Saver interface { Save(key string) error }\n\nfunc New() *Cart {\n\ts := db.Open(db.Config{Name: \"carts\"})\n\treturn &Cart{store: s}\n}\n\nfunc (c *Cart) Save(key string) error {\n\tc.store.Save(key)\n\tfmt.Println(c.Describe())\n\treturn c.store.Load(key)\n}\n",
    "cart/line.go": "package cart\n\ntype Line struct{ Qty int }\n\nfunc describe() string { return total() }\n",
    "cart/total.go": 'package cart\n\nfunc total() string { return "" }\n',
    "cart/cart_test.go": 'package cart\n\nimport "testing"\n\nfunc TestNew(t *testing.T) { New() }\n',
  });
  assert.equal(Object.keys(repo.components).some((id) => id.startsWith("cart/cart_test.go")), false);
  const cart = repo.components["cart/cart.go::Cart"].depends_on;
  for (const dep of ["cart/line.go::Line", "store/store.go::Store", "cart/cart.go::Base", "cart/cart.go::Saver"]) assert.ok(cart.includes(dep), dep);
  assert.ok(repo.components["cart/cart.go::Cart"].base_classes.includes("Saver"));
  for (const dep of ["store/store.go::Open", "store/store.go::Config", "cart/cart.go::Cart"]) assert.ok(repo.components["cart/cart.go::New"].depends_on.includes(dep), dep);
  for (const dep of ["store/store.go::Store.Save", "store/store.go::Store.Load", "cart/cart.go::Base.Describe"]) assert.ok(repo.components["cart/cart.go::Cart.Save"].depends_on.includes(dep), dep);
  assert.ok(repo.components["cart/cart.go::Cart.Save"].depends_on.every((dep) => Object.hasOwn(repo.components, dep)));
  assert.ok(repo.components["cart/cart.go::Base.Describe"].depends_on.includes("cart/line.go::describe"));
  assert.ok(repo.components["cart/line.go::describe"].depends_on.includes("cart/total.go::total"));
  assert.equal(repo.components["store/store.go::Store"].depends_on.includes("cart/cart.go::Saver"), false);

  const scoped = analyzeFiles({
    "walk.go": `package m

type Result struct{ Raw string }

func (r Result) Get(key string) Result { return r }

func (r Result) Exists() bool { return true }

func parse(s string) (int, Result, bool) { return 0, Result{}, true }

func Walk(all []Result, byKey map[string]*Result) {
	_, res, ok := parse("x")
	if ok {
		res := res.Get("a")
		res.Exists()
	}
	for _, r := range all {
		r.Exists()
	}
	byKey["k"].Get("b")
}
`,
  });
  const walk = scoped.components["walk.go::Walk"];
  assert.ok(walk.depends_on.includes("walk.go::Result.Get"));
  assert.ok(walk.depends_on.includes("walk.go::Result.Exists"));
  assert.ok(scoped.relationships.every((rel) => rel.is_resolved));

  const unknown = analyzeFiles({
    "a.go": "package m\n\ntype Parser struct{}\n\nfunc (p *Parser) ParseAll() {}\n\ntype Lexer struct{}\n\nfunc (l *Lexer) Step() {}\n\ntype Walker struct{}\n\nfunc (w *Walker) Step() {}\n\nfunc Run(next func() *Parser, x interface{ Step() }) {\n\tnext().ParseAll()\n\tx.Step()\n}\n",
  });
  assert.ok(unknown.components["a.go::Run"].depends_on.includes("a.go::Parser.ParseAll"));
  assert.equal(unknown.components["a.go::Run"].depends_on.some((dep) => dep.endsWith(".Step")), false);
});

const ZIG_SAMPLE = `//! Geometry primitives.
const std = @import("std");
const util = @import("util.zig");
const Color = @import("color.zig").Color;
const Shade = util.Shade;

/// A point in the plane.
/// Coordinates are integers.
pub const Point = struct {
    const Self = @This();

    x: i32,
    color: Color,

    pub fn init(x: i32) Point {
        return .{ .x = x, .color = Color.black() };
    }

    pub fn add(self: *Self, other: Point) Point {
        self.validate();
        return util.sum(self.*, other);
    }

    fn validate(self: Self) void {
        _ = self;
    }

    pub const Inner = struct {
        pub fn run() void {}
    };
};

pub const Kind = enum { a, b };
pub const Shape = union(enum) { point: Point, none: void };

pub fn List(comptime T: type) type {
    return struct {
        const Self = @This();
        items: []T,

        pub fn push(self: *Self, item: T) void {
            _ = item;
            self.grow();
        }

        fn grow(self: *Self) void {
            _ = self;
        }
    };
}

pub fn main() !void {
    var p: Point = Point{ .x = 1, .color = Color.black() };
    const q = Point.init(2);
    _ = p.add(q);
    var r = Point.init(3);
    r.validate();
    helper();
    Point.Inner.run();
    util.Shade.dim();
    const s = Shade{};
    _ = s;
    std.debug.print("{d}\\n", .{1});
    var list: List(u8) = undefined;
    list.push(1);
    var unknown = getThing();
    unknown.frobnicate();
}

fn helper() void {}

fn getThing() Thing {
    return undefined;
}

test "helper works" {
    helper();
    Point.Inner.run();
}
`;

test("Zig analyzer parity: containers, spans, docs, same-file and cross-file edges", () => {
  const result = analyzeZigFile("geo.zig", ZIG_SAMPLE, []);
  const byName = Object.fromEntries(result.nodes.map((node) => [node.name, node]));
  const edges = new Set(result.relationships.map((rel) => `${rel.caller}->${rel.callee}`));
  assert.equal(byName.Point.component_type, "struct");
  assert.equal(byName.Point.id, "geo.zig::Point");
  assert.equal(byName.Kind.component_type, "class");
  assert.equal(byName.Kind.node_type, "enum");
  assert.equal(byName.Shape.node_type, "union");
  assert.equal(byName["Point.Inner"].component_type, "struct");
  assert.equal(byName["Point.add"].component_type, "method");
  assert.equal(byName["Point.add"].class_name, "Point");
  assert.equal(byName["Point.Inner.run"].class_name, "Point.Inner");
  assert.equal(byName.main.component_type, "function");
  assert.equal(byName.main.class_name, null);
  assert.equal(byName.List.component_type, "struct");
  assert.equal(byName.List.display_name, "generic struct List");
  assert.equal(byName["List.push"].class_name, "List");
  assert.equal(byName.Point.docstring, "A point in the plane.\nCoordinates are integers.");
  assert.equal(byName.Point.has_docstring, true);
  assert.equal(byName.helper.docstring, "");
  assert.deepEqual(byName["Point.add"].parameters, ["self", "other"]);
  assert.equal(byName.Point.start_line, 9);
  assert.equal(byName.Point.end_line, 31);
  assert.equal(byName["Point.init"].start_line, 15);
  assert.ok(byName["Point.init"].source_code.trimStart().startsWith("pub fn init"));
  for (const edge of [
    ["geo.zig::main", "geo.zig::helper"],
    ["geo.zig::main", "geo.zig::Point.init"],
    ["geo.zig::main", "geo.zig::Point.Inner.run"],
    ["geo.zig::main", "geo.zig::Point.add"],
    ["geo.zig::main", "geo.zig::Point.validate"],
    ["geo.zig::Point.add", "geo.zig::Point.validate"],
    ["geo.zig::List.push", "geo.zig::List.grow"],
    ["geo.zig::main", "geo.zig::List.push"],
    ["geo.zig::main", "geo.zig::Point"],
    ["geo.zig::Point.add", "geo.zig::Point"],
    ["geo.zig::Shape", "geo.zig::Point"],
    ["geo.zig::main", "geo.zig::List"],
  ]) assert.ok(edges.has(edge.join("->")), edge.join("->"));
  assert.equal(result.relationships.some((rel) => rel.caller === rel.callee), false);
  assert.equal(result.relationships.some((rel) => rel.callee.includes("print") || rel.callee.startsWith("std")), false);
  const unknown = result.relationships.find((rel) => rel.callee === "frobnicate");
  assert.ok(unknown && unknown.is_resolved === false);
  const testBlock = ZIG_SAMPLE.split("\n").findIndex((line) => line.startsWith('test ')) + 1;
  assert.ok(result.relationships.every((rel) => (rel.call_line ?? 0) < testBlock));
  const broken = analyzeZigFile("broken.zig", "pub fn broken( {", []);
  assert.ok(Array.isArray(broken.nodes));
  assert.deepEqual(analyzeZigFile("empty.zig", "", []).nodes, []);

  const files = [
    source("geo.zig", ZIG_SAMPLE),
    source("util.zig", "pub const Shade = struct {\n    pub fn dim() void {}\n};\n\npub fn sum(a: anytype, b: anytype) i32 {\n    _ = a;\n    _ = b;\n    return 0;\n}\n\npub extern fn ext_call() void;\n"),
    source("color.zig", 'pub const Color = @import("palette/color.zig").Color;\n'),
    source("palette/color.zig", "pub const Color = struct {\n    pub fn black() Color {\n        return .{};\n    }\n};\n"),
  ];
  const global = analyzeSourceFiles(files, files);
  const globalEdges = new Set(global.relationships.map((rel) => `${rel.caller}->${rel.callee}`));
  for (const edge of [
    ["geo.zig::Point.add", "util.zig::sum"],
    ["geo.zig::main", "util.zig::Shade.dim"],
    ["geo.zig::main", "util.zig::Shade"],
    ["geo.zig::Point.init", "palette/color.zig::Color.black"],
    ["geo.zig::Point", "palette/color.zig::Color"],
  ]) assert.ok(globalEdges.has(edge.join("->")), edge.join("->"));
});

test("Lean analyzer parity: declarations, namespaces, docs, masking and imports", () => {
  const point = `/-! Geometry primitives. -/
namespace Geo

/-- A point in the plane.
Coordinates are naturals. -/
structure Point where
  x : Nat
  y : Nat
  deriving Repr

def Point.add (p q : Point) : Point :=
  let s := p.x + q.x
  { x := s, y := p.y + q.y }

@[simp]
theorem Point.add_zero (p : Point) : Point.add p ⟨0, 0⟩ = p := by
  cases p
  simp [Point.add, Nat.add_zero]

inductive Shape where
  | dot (p : Point)
  | segment (a b : Point)

def Shape.start : Shape → Point
  | .dot p => p
  | .segment a _ => a

private def secret : Nat := 1

instance : Add Point := ⟨Point.add⟩

section Ops
open Point in
def double (p : Point) : Point := add p p
end Ops

end Geo
`;
  const use = `import Geo.Point

open Geo

def origin : Point := Point.mk 0 0

def first (s : Shape) : Point := Shape.start s

def shapes : List Shape := [Shape.dot origin, .segment origin origin]

def leak : Nat := secret

lemma origin_x : origin.x = 0 := rfl

def report : IO Unit := do
  let p ← pure origin
  IO.println s!"{p.x}"
  #eval first (Shape.dot p)

def after : Point := double origin

def external := Nat.add_comm 1 2
`;
  const island = `def lonely : Nat := Geo.secret

def notImported := Geo.Point.add
`;
  const result = analyzeFiles([
    ["src/Geo/Point.lean", point],
    ["src/Geo/Use.lean", use],
    ["src/Island.lean", island],
    [".lake/packages/dep/Dep.lean", "def dep := 1\n"],
  ]);
  const byQ = Object.fromEntries(result.nodes.map((node) => [node.qualified_name, node]));
  const P = "src/Geo/Point.lean::";
  const U = "src/Geo/Use.lean::";
  assert.deepEqual([byQ["Geo.Point"].component_type, byQ["Geo.Point"].node_type], ["struct", "structure"]);
  assert.deepEqual([byQ["Geo.Point.add"].component_type, byQ["Geo.Point.add"].node_type], ["function", "def"]);
  assert.equal(byQ["Geo.Point.add_zero"].node_type, "theorem");
  assert.equal(byQ["Geo.Shape"].node_type, "inductive");
  assert.equal(byQ["Geo.double"].node_type, "def");
  assert.equal(byQ["origin_x"].node_type, "theorem");
  assert.ok(Object.keys(byQ).some((name) => name.startsWith("Geo.instance_L")));
  assert.ok(Object.values(byQ).filter((node) => node.relative_path.endsWith(".lean")).every((node) => node.language === "lean"));
  assert.equal(byQ["Geo.Point"].docstring, "A point in the plane.\nCoordinates are naturals.");
  assert.equal(result.nodes.some((node) => node.relative_path.includes(".lake")), false);
  for (const edge of [
    [P + "Geo.Point.add", P + "Geo.Point"],
    [P + "Geo.Point.add_zero", P + "Geo.Point"],
    [P + "Geo.Point.add_zero", P + "Geo.Point.add"],
    [P + "Geo.Shape", P + "Geo.Point"],
    [P + "Geo.Shape.start", P + "Geo.Shape"],
    [P + "Geo.double", P + "Geo.Point.add"],
    [U + "origin", P + "Geo.Point"],
    [U + "first", P + "Geo.Shape.start"],
    [U + "shapes", P + "Geo.Shape"],
    [U + "shapes", U + "origin"],
    [U + "origin_x", U + "origin"],
    [U + "after", P + "Geo.double"],
  ]) assert.ok(result.edgeSet.has(edge.join("->")), edge.join("->"));

  const direct = analyzeLeanFile("src/Geo/Point.lean", point);
  assert.equal(direct.nodes.some((node) => node.name === "Geo.Point"), true);
  assert.deepEqual(analyzeLeanFile("src/E.lean", "").nodes, []);

  const maskSource = 'def a := "-- not a comment" -- é comment\n/- block /- nested -/ -/ def b := \'x\'\n';
  const masked = maskLeanSource(maskSource);
  assert.equal(masked.split("\n").length, maskSource.split("\n").length);
  assert.equal(Buffer.byteLength(masked, "utf8"), Buffer.byteLength(maskSource, "utf8"));
  assert.equal(masked.includes("not a comment"), false);
  assert.equal(masked.includes("nested"), false);
  assert.ok(masked.includes("def b"));
  const interpolated = maskLeanSource('def c := s!"x {y} -- z"\ndef d\' := r#"q"# ++ a\'\n');
  assert.equal(interpolated.includes("-- z"), false);
  assert.equal(interpolated.includes('"q"'), false);
  assert.ok(interpolated.includes("def d' :="));
  assert.ok(interpolated.includes("a'"));
  const scan = scanLeanHeaders(maskLeanSource("import Mathlib.Data.Nat\nimport Foo\n#eval 1\ntheorem t : True := trivial\n"));
  assert.deepEqual(scan.imports, ["Mathlib.Data.Nat", "Foo"]);
  assert.deepEqual(scan.declarations.map((decl) => decl.fqn), ["t"]);
  for (const [raw, expected] of [["Foo.bar", "Foo.bar"], ["@Foo.bar", "Foo.bar"], ["«weird name».x", "weird name.x"], ["p.1", "p"], [".dot", null], ["fun", null]]) {
    assert.equal(normalizeLeanReference(raw), expected, raw);
  }
});

test("Ruby analyzer parity: modules, classes, methods, docs, parameters and edges", () => {
  const sample = `require "json"
require_relative "helpers/formatter"

module Pipeline
  # Buffers events before flushing them downstream.
  class Buffer < BaseBuffer
    include Enumerable
    include Flushable

    def initialize(size)
      @size = size
      @items = []
    end

    def push(event)
      validate(event)
      @items.push(event)
      Formatter.render(event)
    end

    def validate(event)
      raise ArgumentError if event.nil?
    end

    def self.build(size)
      Buffer.new(size)
    end
  end

  def self.default_buffer
    Buffer.new(10)
  end
end

def standalone_helper(value)
  value.to_s
end
`;
  const result = analyzeRubyFile("buffer.rb", sample);
  const byName = Object.fromEntries(result.nodes.map((node) => [node.name, node]));
  const edges = new Set(result.relationships.map((rel) => `${rel.caller}->${rel.callee}:${rel.is_resolved}`));
  assert.equal(byName.Pipeline.component_type, "module");
  assert.equal(byName.Buffer.component_type, "class");
  assert.deepEqual(byName.Buffer.base_classes, ["BaseBuffer"]);
  assert.equal(byName["Buffer.push"].component_type, "method");
  assert.equal(byName["Buffer.push"].class_name, "Buffer");
  assert.equal(byName["Buffer.build"].component_type, "method");
  assert.equal(byName["Pipeline.default_buffer"].component_type, "method");
  assert.equal(byName.standalone_helper.component_type, "function");
  assert.equal(byName["Buffer.initialize"].component_type, "method");
  assert.equal(byName.Buffer.id, "buffer.rb::Buffer");
  assert.equal(byName["Buffer.push"].id, "buffer.rb::Buffer.push");
  assert.ok(byName.Buffer.has_docstring);
  assert.ok(byName.Buffer.docstring.includes("Buffers events"));
  assert.deepEqual(byName["Buffer.push"].parameters, ["event"]);
  assert.ok(result.nodes.every((node) => node.language === "ruby"));
  for (const edge of [
    ["buffer.rb::Buffer", "BaseBuffer", false],
    ["buffer.rb::Buffer", "Flushable", false],
    ["buffer.rb::Buffer.push", "buffer.rb::Buffer.validate", true],
    ["buffer.rb::Buffer.push", "Formatter.render", false],
    ["buffer.rb::Buffer.build", "buffer.rb::Buffer", true],
    ["buffer.rb::Pipeline.default_buffer", "buffer.rb::Buffer", true],
  ]) assert.ok(edges.has(`${edge[0]}->${edge[1]}:${edge[2]}`), edge.join("->"));
  assert.equal(result.relationships.some((rel) => rel.callee === "Enumerable"), false);
  assert.equal(result.relationships.some((rel) => rel.callee.endsWith("raise") || rel.callee.endsWith("to_s")), false);
});

const RUST_SAMPLE = `use std::collections::HashMap;

/// Base contract for buffers that can be flushed.
pub trait Flushable {
    fn flush(&mut self);
}

/// Structured logger used by buffers.
pub struct Logger;

impl Logger {
    pub fn new() -> Self {
        Logger
    }

    pub fn warn(&self, message: &str) {}
}

pub struct Event {
    pub id: u64,
}

pub enum Signal {
    Stop,
    Emit(Event),
}

/// Buffers events before flushing them downstream.
#[derive(Debug, Clone)]
pub struct Buffer<T> {
    capacity: usize,
    logger: Logger,
    items: Vec<T>,
    index: HashMap<u64, Event>,
}

impl<T> Buffer<T> {
    pub fn new(capacity: usize) -> Self {
        Self::with_logger(capacity, Logger::new())
    }

    fn with_logger(capacity: usize, logger: Logger) -> Self {
        Buffer { capacity, logger, items: Vec::new(), index: HashMap::new() }
    }

    pub fn push(&mut self, item: T) {
        self.validate();
        self.logger.warn("pushed");
        let local = Logger::new();
        local.warn("local");
        let event = Event { id: 1 };
        record(&event);
        external_service::ping();
        self.items.push(item);
        std::mem::drop(event);
    }

    fn validate(&self) -> bool {
        self.items.len().checked_add(1).unwrap() <= self.capacity
    }
}

impl<T> Flushable for Buffer<T> {
    fn flush(&mut self) {
        self.items.clear();
    }
}

pub fn record(event: &Event) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pushes() {
        let mut buffer: Buffer<u8> = Buffer::new(4);
        buffer.push(1);
    }
}
`;

test("Rust analyzer parity: traits, structs, enums, docs, type/call edges and cfg test skip", () => {
  const result = analyzeRustFile("buffer.rs", RUST_SAMPLE);
  const byName = Object.fromEntries(result.nodes.map((node) => [node.name, node]));
  const edges = new Set(result.relationships.map((rel) => `${rel.caller}->${rel.callee}`));
  assert.equal(byName.Buffer.component_type, "struct");
  assert.equal(byName.Buffer.node_type, "struct");
  assert.equal(byName.Flushable.component_type, "interface");
  assert.equal(byName.Flushable.node_type, "trait");
  assert.equal(byName.Signal.component_type, "class");
  assert.equal(byName.Signal.node_type, "enum");
  assert.equal(byName["Flushable.flush"].component_type, "method");
  assert.equal(byName["Buffer.flush"].class_name, "Buffer");
  assert.equal(byName["Buffer.new"].component_type, "method");
  assert.equal(byName["Logger.warn"].class_name, "Logger");
  assert.equal(byName.record.component_type, "function");
  assert.equal(byName.Buffer.id, "buffer.rs::Buffer");
  assert.ok(result.nodes.every((node) => node.language === "rust"));
  assert.deepEqual(byName.Buffer.base_classes, ["Flushable"]);
  assert.ok(edges.has("buffer.rs::Buffer->buffer.rs::Flushable"));
  assert.equal(byName.Buffer.docstring, "/// Buffers events before flushing them downstream.");
  assert.equal(byName.Flushable.has_docstring, true);
  assert.equal(byName.Event.has_docstring, false);
  assert.deepEqual(byName["Logger.warn"].parameters, ["&self", "message: &str"]);
  assert.equal(result.nodes.some((node) => node.name.includes("pushes")), false);
  assert.equal(result.relationships.some((rel) => rel.caller.includes("pushes")), false);
  for (const edge of [
    ["buffer.rs::Buffer", "buffer.rs::Logger"],
    ["buffer.rs::Buffer", "buffer.rs::Event"],
    ["buffer.rs::Signal", "buffer.rs::Event"],
    ["buffer.rs::Buffer.new", "buffer.rs::Buffer.with_logger"],
    ["buffer.rs::Buffer.new", "buffer.rs::Logger.new"],
    ["buffer.rs::Buffer.with_logger", "buffer.rs::Buffer"],
    ["buffer.rs::Buffer.push", "buffer.rs::Event"],
    ["buffer.rs::Buffer.push", "buffer.rs::Buffer.validate"],
    ["buffer.rs::Buffer.push", "buffer.rs::Logger.warn"],
    ["buffer.rs::Buffer.push", "buffer.rs::record"],
  ]) assert.ok(edges.has(edge.join("->")), edge.join("->"));
  const callees = new Set(result.relationships.map((rel) => rel.callee));
  for (const noise of ["unwrap", "len", "clear", "push", "drop", "Vec.new", "HashMap.new"]) assert.equal(callees.has(noise), false, noise);
  assert.equal([...callees].some((callee) => callee.startsWith("std")), false);
  assert.ok(result.relationships.some((rel) => !rel.is_resolved && rel.callee === "ping"));
  assert.ok(result.relationships.some((rel) => !rel.is_resolved && rel.callee === "checked_add"));

  const modules = analyzeRustFile("mods.rs", "mod alpha {\n    pub fn run() { helper(); }\n    fn helper() {}\n}\nmod beta {\n    pub fn run() {}\n}\n");
  assert.deepEqual(new Set(modules.nodes.map((node) => node.name)), new Set(["alpha.run", "alpha.helper", "beta.run"]));
  assert.ok(modules.relationships.some((rel) => rel.caller === "mods.rs::alpha.run" && rel.callee === "mods.rs::alpha.helper"));

  const global = analyzeFiles([
    ["src/util.rs", "pub struct Config { pub name: String }\n\npub fn helper(config: &Config) {}\n"],
    ["src/lib.rs", "mod util;\nuse crate::util::Config;\n\npub struct App { config: Config }\n\nimpl App {\n    pub fn run(&self) { util::helper(&self.config); }\n}\n"],
  ]);
  assert.ok(global.components["src/lib.rs::App"].depends_on.includes("src/util.rs::Config"));
  assert.ok(global.components["src/lib.rs::App.run"].depends_on.includes("src/util.rs::helper"));
  assert.deepEqual(analyzeRustFile("empty.rs", "").nodes, []);
});

const SCALA_SAMPLE = `package pipeline

/** Base contract for buffers that can be flushed. */
trait Flushable {
  def flush(): Unit
}

/** Structured logger used by buffers. */
class Logger {
  def warn(message: String): Unit = ()
}

/** Buffers events before flushing them downstream. */
class Buffer(capacity: Int, logger: Logger) extends BaseBuffer with Flushable {

  def push(item: Int): Unit = {
    validate(item)
    logger.warn("pushed")
    ExternalService.ping()
  }

  def validate(item: Int): Unit = {
    require(item >= 0)
  }

  def flush(): Unit = {
    println("flushing")
  }
}

/** Companion object for Buffer. */
object Buffer {
  def apply(capacity: Int): Buffer = new Buffer(capacity, new Logger())
}

def standaloneHelper(value: Int): Int = value + 1
`;

test("Scala analyzer parity: traits, classes, companion objects, docs, parameters and edges", () => {
  const result = analyzeScalaFile("buffer.scala", SCALA_SAMPLE);
  const byName = Object.fromEntries(result.nodes.map((node) => [node.name, node]));
  const edges = new Set(result.relationships.map((rel) => `${rel.caller}->${rel.callee}:${rel.is_resolved}`));
  assert.equal(byName.Flushable.component_type, "interface");
  assert.equal(byName.Flushable.node_type, "trait");
  assert.equal(byName.Buffer.component_type, "class");
  assert.equal(byName.Buffer.node_type, "class");
  assert.deepEqual(byName.Buffer.base_classes, ["BaseBuffer", "Flushable"]);
  assert.equal(byName["Buffer.push"].component_type, "method");
  assert.equal(byName["Buffer.push"].class_name, "Buffer");
  assert.equal(byName["Buffer.validate"].component_type, "method");
  assert.equal(byName.standaloneHelper.component_type, "function");
  assert.equal(byName["Buffer$"].component_type, "class");
  assert.equal(byName["Buffer$"].node_type, "object");
  assert.equal(byName["Buffer$.apply"].component_type, "method");
  assert.equal(byName["Buffer$.apply"].class_name, "Buffer$");
  assert.equal(byName.Buffer.id, "buffer.scala::Buffer");
  assert.equal(byName["Buffer$"].id, "buffer.scala::Buffer$");
  assert.equal(byName["Buffer$.apply"].id, "buffer.scala::Buffer$.apply");
  assert.ok(result.nodes.every((node) => node.language === "scala"));
  assert.ok(byName.Buffer.has_docstring);
  assert.ok(byName.Buffer.docstring.includes("Buffers events"));
  assert.deepEqual(byName["Buffer.push"].parameters, ["item: Int"]);
  for (const edge of [
    ["buffer.scala::Buffer", "BaseBuffer", false],
    ["buffer.scala::Buffer", "buffer.scala::Flushable", true],
    ["buffer.scala::Buffer", "buffer.scala::Logger", true],
    ["buffer.scala::Buffer.push", "buffer.scala::Buffer.validate", true],
    ["buffer.scala::Buffer.push", "buffer.scala::Logger.warn", true],
    ["buffer.scala::Buffer.push", "ExternalService.ping", false],
    ["buffer.scala::Buffer$.apply", "buffer.scala::Buffer", true],
    ["buffer.scala::Buffer$.apply", "buffer.scala::Logger", true],
  ]) assert.ok(edges.has(`${edge[0]}->${edge[1]}:${edge[2]}`), edge.join("->"));
  assert.equal(result.relationships.some((rel) => rel.callee.endsWith("require") || rel.callee.endsWith("println")), false);

  const scala3 = analyzeScalaFile("shapes.scala", `package shapes

enum Color:
  case Red, Green, Blue

trait Shape:
  def area: Double

case class Circle(radius: Double) extends Shape:
  def area: Double = Math.PI * radius * radius
`);
  const s3 = Object.fromEntries(scala3.nodes.map((node) => [node.name, node]));
  assert.equal(s3.Color.component_type, "class");
  assert.equal(s3.Color.node_type, "enum");
  assert.equal(s3.Shape.component_type, "interface");
  assert.equal(s3.Circle.component_type, "class");
  assert.deepEqual(s3.Circle.base_classes, ["Shape"]);
  assert.equal(s3["Circle.area"].component_type, "method");

  const curried = analyzeScalaFile("curried.scala", "class Curried {\n  def add(x: Int)(y: Int): Int = x + y\n}\n");
  assert.deepEqual(curried.nodes.find((node) => node.name === "Curried.add").parameters, ["x: Int", "y: Int"]);

  const parameterizedTrait = analyzeScalaFile("pt.scala", "class Logger {\n  def warn(message: String): Unit = ()\n}\n\ntrait Parameterized(logger: Logger) {\n  def use(): Unit = logger.warn(\"x\")\n}\n");
  assert.ok(parameterizedTrait.relationships.some((rel) => rel.caller === "pt.scala::Parameterized" && rel.callee === "pt.scala::Logger" && rel.is_resolved));

  const unresolved = analyzeScalaFile("worker.scala", "class Worker {\n  def run(param: Unknown): Unit = {\n    doWork()\n    param.process()\n    val x = compute()\n    x.finish()\n  }\n}\n");
  const unresolvedEdges = new Set(unresolved.relationships.map((rel) => `${rel.callee}:${rel.is_resolved}`));
  for (const expected of ["doWork:false", "Unknown.process:false", "compute:false", "finish:false"]) assert.ok(unresolvedEdges.has(expected), expected);
  assert.deepEqual(analyzeScalaFile("empty.scala", "").nodes, []);
});


test("compact Scala methods, PHP traits/self and Java/C# generic/annotation edges", () => {
  const scala = analyzeScalaFile("x.scala", `class Buffer { def push(x: Int): Unit = validate(x); def validate(x: Int): Unit = () }
object Buffer { def apply(): Buffer = new Buffer() }
`);
  const scalaIds = new Set(scala.nodes.map((node) => node.id));
  for (const id of ["x.scala::Buffer", "x.scala::Buffer.push", "x.scala::Buffer.validate", "x.scala::Buffer$", "x.scala::Buffer$.apply"]) {
    assert.ok(scalaIds.has(id), id);
  }
  assert.ok(scala.relationships.some((rel) => rel.caller === "x.scala::Buffer.push" && rel.callee === "x.scala::Buffer.validate" && rel.is_resolved));
  assert.ok(scala.relationships.some((rel) => rel.caller === "x.scala::Buffer$.apply" && rel.callee === "x.scala::Buffer" && rel.is_resolved));
  const rustInline = analyzeRustFile("b.rs", "pub struct B { x: u64 }\nimpl B { fn f(&self) -> bool { self.x.checked_add(1).unwrap() <= 1 } }\n");
  assert.ok(rustInline.nodes.some((node) => node.id === "b.rs::B.f" && node.class_name === "B"));
  assert.ok(rustInline.relationships.some((rel) => rel.caller === "b.rs::B.f" && rel.callee === "checked_add" && !rel.is_resolved));

  const php = analyzePhpFile("src/Service.php", `<?php
trait Logs { public function log(): void {} }
class Service {
  use Logs;
  public function run(): void { self::helper(); $this->log(); }
  private static function helper(): void {}
}
`);
  const phpEdges = php.relationships.map((rel) => `${rel.caller}->${rel.callee}:${rel.is_resolved}`);
  assert.ok(phpEdges.includes("src/Service.php::Service->src/Service.php::Logs:true"));
  assert.ok(phpEdges.includes("src/Service.php::Service.run->src/Service.php::Service.helper:true"));
  assert.ok(phpEdges.includes("src/Service.php::Service.run->src/Service.php::Logs.log:true"));

  const java = analyzeJavaFile("A.java", `class Repo<T> {
  private List<T> items;
  <U> U convert(@NonNull U value) { return value; }
}
`);
  const javaEdges = java.relationships.map((rel) => rel.callee);
  assert.ok(javaEdges.includes("List"));
  assert.equal(javaEdges.includes("NonNull"), false);
  assert.equal(javaEdges.includes("U"), false);
  assert.equal(javaEdges.includes("T"), false);

  const csharp = analyzeFile("A.cs", `namespace Demo {
  public class Repo<T> where T : class {
    public T Find<TItem>(TItem id) { return this.Load(id); }
    protected T Load(object id) { return default; }
  }
}`, "csharp");
  assert.ok(csharp.nodes.some((node) => node.id === "A.cs::Repo.Find"));
  assert.ok(csharp.relationships.some((rel) => rel.caller === "A.cs::Repo.Find" && rel.callee === "A.cs::Repo.Load"));
  assert.equal(csharp.relationships.some((rel) => rel.callee === "TItem" || rel.callee === "T"), false);
});
