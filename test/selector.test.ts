import test from "node:test";
import assert from "node:assert/strict";
import { parseProtocolList, parseSelector } from "../src/parse/selector.js";

test("no-argument selector", () => {
  assert.equal(parseSelector("reloadData"), "reloadData");
  assert.equal(parseSelector("  sharedInstance  "), "sharedInstance");
});

test("single-argument selector", () => {
  assert.equal(parseSelector("setName:(NSString *)name"), "setName:");
});

test("multi-part selector keeps every part", () => {
  assert.equal(
    parseSelector("tableView:(UITableView *)tv numberOfRowsInSection:(NSInteger)section"),
    "tableView:numberOfRowsInSection:",
  );
});

test("block parameters do not leak selector parts", () => {
  // The block type contains both parentheses and a colon-free signature that a
  // naive split(":") would mangle.
  assert.equal(
    parseSelector("loadWithCompletion:(void (^)(NSError *error))completion"),
    "loadWithCompletion:",
  );
  assert.equal(
    parseSelector("fetch:(NSURL *)url then:(void (^)(id result, NSError *e))handler"),
    "fetch:then:",
  );
});

test("generics in types do not leak selector parts", () => {
  assert.equal(
    parseSelector("apply:(NSArray<NSString *> *)items to:(NSDictionary<NSString *, id> *)map"),
    "apply:to:",
  );
});

test("protocol lists are parsed and junk is dropped", () => {
  assert.deepEqual(parseProtocolList("<UITableViewDelegate, UITableViewDataSource>"), [
    "UITableViewDelegate",
    "UITableViewDataSource",
  ]);
  assert.deepEqual(parseProtocolList(undefined), []);
  assert.deepEqual(parseProtocolList("<>"), []);
});
