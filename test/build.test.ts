import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { buildIndex, effectiveMethods } from "../src/indexer/build.js";
import { buildImportGraph } from "../src/analysis/graph.js";
import { findDeadClassCandidates } from "../src/analysis/deadcode.js";

async function fixture(files: Record<string, string>): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "objc-atlas-"));
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(root, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, body, "utf8");
  }
  return root;
}

test("a category declared in a header and implemented in a .m is reported once", async () => {
  const root = await fixture({
    "BWThing.h": "@interface BWThing : NSObject\n@end\n",
    "BWThing.m": "#import \"BWThing.h\"\n@implementation BWThing\n@end\n",
    "BWThing+Extra.h": "#import \"BWThing.h\"\n@interface BWThing (Extra)\n- (void)extraOne;\n@end\n",
    "BWThing+Extra.m": "#import \"BWThing+Extra.h\"\n@implementation BWThing (Extra)\n- (void)extraOne {}\n- (void)helperTwo {}\n@end\n",
  });

  const index = await buildIndex({ root });
  const extras = index.categories.filter((c) => c.onClass === "BWThing" && c.name === "Extra");

  assert.equal(extras.length, 1, "declaration and implementation must merge into one record");
  assert.ok(extras[0]!.loc.file.endsWith(".h"), "the header declaration is the useful location");
  assert.deepEqual(
    extras[0]!.methods.map((m) => m.selector).sort(),
    ["extraOne", "helperTwo"],
    "methods from both halves are unioned without duplicates",
  );

  await fs.rm(root, { recursive: true, force: true });
});

test("category methods appear in the owning class's effective method list", async () => {
  const root = await fixture({
    "BWThing.h": "@interface BWThing : NSObject\n- (void)base;\n@end\n",
    "BWThing.m": "#import \"BWThing.h\"\n@implementation BWThing\n- (void)base {}\n@end\n",
    "BWThing+Extra.h": "@interface BWThing (Extra)\n- (void)extraOne;\n@end\n",
  });

  const index = await buildIndex({ root });
  const selectors = effectiveMethods(index, "BWThing").map((m) => m.selector);

  assert.ok(selectors.includes("base"));
  assert.ok(selectors.includes("extraOne"), "a category method is part of what the class responds to");
  assert.equal(
    effectiveMethods(index, "BWThing").find((m) => m.selector === "extraOne")!.via,
    "Extra",
    "and it is attributed to the category it came from",
  );

  await fs.rm(root, { recursive: true, force: true });
});

test("a category on a framework class is flagged as external", async () => {
  const root = await fixture({
    "NSString+BW.h": "@interface NSString (BW)\n- (NSString *)bw_trimmed;\n@end\n",
  });

  const index = await buildIndex({ root });
  const cat = index.categories.find((c) => c.onClass === "NSString");

  assert.ok(cat);
  assert.equal(cat!.onExternalClass, true);

  await fs.rm(root, { recursive: true, force: true });
});

test("XCTestCase subclasses are never reported as dead code", async () => {
  const root = await fixture({
    "BWThingTests.h": "@interface BWThingTests : XCTestCase\n@end\n",
    "BWThingTests.m": "#import \"BWThingTests.h\"\n@implementation BWThingTests\n- (void)testThing {}\n@end\n",
    "BWOrphan.h": "@interface BWOrphan : NSObject\n@end\n",
    "BWOrphan.m": "#import \"BWOrphan.h\"\n@implementation BWOrphan\n@end\n",
  });

  const index = await buildIndex({ root });
  const dead = findDeadClassCandidates(index, buildImportGraph(index)).map((d) => d.className);

  assert.ok(!dead.includes("BWThingTests"), "the test runner finds these through the runtime");
  assert.ok(dead.includes("BWOrphan"));

  await fs.rm(root, { recursive: true, force: true });
});

test("file-private classes declared inside a .m are not reported as dead code", async () => {
  const root = await fixture({
    "BWPublic.h": "@interface BWPublic : NSObject\n@end\n",
    "BWPublic.m": [
      "#import \"BWPublic.h\"",
      "@interface BWPrivateHelper : NSObject",
      "@end",
      "@implementation BWPrivateHelper",
      "@end",
      "@implementation BWPublic",
      "- (void)go { BWPrivateHelper *h = [BWPrivateHelper new]; }",
      "@end",
    ].join("\n"),
    "Client.m": "#import \"BWPublic.h\"\n",
  });

  const index = await buildIndex({ root });
  const dead = findDeadClassCandidates(index, buildImportGraph(index)).map((d) => d.className);

  assert.ok(
    !dead.includes("BWPrivateHelper"),
    "intra-file use is invisible to an import graph, so file-private classes must be excluded",
  );

  await fs.rm(root, { recursive: true, force: true });
});

test("nib-instantiated classes are picked up from storyboards", async () => {
  const root = await fixture({
    "BWNibView.h": "@interface BWNibView : UIView\n@end\n",
    "BWNibView.m": "#import \"BWNibView.h\"\n@implementation BWNibView\n@end\n",
    "Base.lproj/Main.storyboard": '<?xml version="1.0"?>\n<document>\n<view customClass="BWNibView"/>\n</document>\n',
  });

  const index = await buildIndex({ root });
  assert.deepEqual(index.ibClasses, ["BWNibView"]);

  const dead = findDeadClassCandidates(index, buildImportGraph(index)).map((d) => d.className);
  assert.ok(!dead.includes("BWNibView"));

  await fs.rm(root, { recursive: true, force: true });
});

test("Pods and build directories are excluded from the index", async () => {
  const root = await fixture({
    "App.h": "@interface App : NSObject\n@end\n",
    "Pods/Vendor/Vendor.h": "@interface Vendor : NSObject\n@end\n",
    "build/Generated.h": "@interface Generated : NSObject\n@end\n",
  });

  const index = await buildIndex({ root });
  assert.deepEqual(Object.keys(index.classes), ["App"]);

  await fs.rm(root, { recursive: true, force: true });
});

test("classes named in Info.plist are not reported as dead code", async () => {
  const root = await fixture({
    "BWAppDelegate.h": "@interface BWAppDelegate : NSObject\n@end\n",
    "BWAppDelegate.m": "#import \"BWAppDelegate.h\"\n@implementation BWAppDelegate\n@end\n",
    "Info.plist": [
      '<?xml version="1.0"?>',
      "<plist><dict>",
      "<key>NSPrincipalClass</key><string>BWAppDelegate</string>",
      "<key>CFBundleIdentifier</key><string>com.example.app</string>",
      "</dict></plist>",
    ].join("\n"),
  });

  const index = await buildIndex({ root });
  assert.ok(index.plistClasses.includes("BWAppDelegate"));
  assert.ok(
    !index.plistClasses.includes("com.example.app"),
    "bundle identifiers are not class names",
  );

  const dead = findDeadClassCandidates(index, buildImportGraph(index)).map((d) => d.className);
  assert.ok(!dead.includes("BWAppDelegate"), "the system instantiates this by name at launch");

  await fs.rm(root, { recursive: true, force: true });
});
