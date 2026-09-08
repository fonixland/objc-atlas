import test from "node:test";
import assert from "node:assert/strict";
import { blankCommentsAndStrings, lineIndex } from "../src/parse/strip.js";

test("line numbers survive comment blanking", () => {
  const src = ["#import \"A.h\"", "// @interface Ghost : NSObject", "@interface Real : NSObject", "@end"].join("\n");
  const blanked = blankCommentsAndStrings(src);

  assert.equal(blanked.length, src.length, "blanking must preserve length");
  assert.equal(blanked.split("\n").length, src.split("\n").length, "blanking must preserve line count");
  assert.ok(!blanked.includes("Ghost"), "commented-out declaration must be blanked");
  assert.ok(blanked.includes("Real"), "real declaration must survive");
});

test("block comments spanning lines keep newlines", () => {
  const src = "A\n/* line one\n   @interface Nope : NSObject\n*/\nB";
  const blanked = blankCommentsAndStrings(src);
  assert.equal(blanked.split("\n").length, 5);
  assert.ok(!blanked.includes("Nope"));
  assert.ok(blanked.includes("B"));
});

test("string contents are blanked by default but the quotes remain", () => {
  const src = '  NSString *s = @"@interface Fake : NSObject";';
  const blanked = blankCommentsAndStrings(src);
  assert.ok(!blanked.includes("Fake"));
  assert.ok(blanked.includes('@"'));
});

test("string contents can be preserved for the dynamic-reference scanner", () => {
  const src = 'NSSelectorFromString(@"doThing:")';
  const kept = blankCommentsAndStrings(src, { blankStrings: false });
  assert.ok(kept.includes("doThing:"));
});

test("lineIndex maps offsets to 1-based lines", () => {
  const src = "a\nbb\nccc";
  const at = lineIndex(src);
  assert.equal(at(0), 1);
  assert.equal(at(2), 2);
  assert.equal(at(5), 3);
});
