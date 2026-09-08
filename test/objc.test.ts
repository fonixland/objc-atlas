import test from "node:test";
import assert from "node:assert/strict";
import { parseObjCFile } from "../src/parse/objc.js";

const HEADER = `
#import <UIKit/UIKit.h>
#import "BWDataStore.h"

@class BWUser;

@protocol BWFeedDelegate <NSObject>
- (void)feedDidRefresh:(id)feed;
@optional
- (void)feed:(id)feed didFailWithError:(NSError *)error;
@end

@interface BWFeedViewController : UIViewController <UITableViewDelegate, BWFeedDelegate> {
    NSInteger _pageIndex;
    BOOL _loading;
}

@property (nonatomic, strong) NSArray<BWUser *> *users;
@property (nonatomic, weak) id<BWFeedDelegate> delegate;

- (void)refresh;
- (void)loadPage:(NSInteger)page completion:(void (^)(NSError *error))completion;
+ (instancetype)feedWithStore:(BWDataStore *)store;
@end

@interface BWFeedViewController (Analytics)
- (void)trackImpression:(NSString *)name;
@end
`;

const IMPL = `
#import "BWFeedViewController.h"

// - (void)commentedOutMethod;

@implementation BWFeedViewController

- (void)refresh {
    [self.tableView addTarget:self action:@selector(handleRefresh:) forControlEvents:UIControlEventValueChanged];
    [self performSelector:@selector(loadPage:completion:) withObject:nil];
    id cls = NSClassFromString(@"BWLegacyLoader");
    [self setValue:@1 forKey:@"pageIndex"];
    NSString *note = @"@selector(notARealReference)";
}

- (void)handleRefresh:(id)sender {
}

@end
`;

test("parses protocol, class, ivars, properties and methods", () => {
  const { classes, protocols, categories } = parseObjCFile("BWFeedViewController.h", HEADER);

  assert.equal(protocols.length, 1);
  assert.equal(protocols[0]!.name, "BWFeedDelegate");
  assert.deepEqual(
    protocols[0]!.methods.map((m) => m.selector).sort(),
    ["feed:didFailWithError:", "feedDidRefresh:"],
  );

  assert.equal(classes.length, 1);
  const cls = classes[0]!;
  assert.equal(cls.name, "BWFeedViewController");
  assert.equal(cls.superclass, "UIViewController");
  assert.deepEqual(cls.protocols, ["UITableViewDelegate", "BWFeedDelegate"]);
  assert.deepEqual(cls.ivars.sort(), ["_loading", "_pageIndex"]);
  assert.deepEqual(cls.properties.map((p) => p.name).sort(), ["delegate", "users"]);

  const selectors = cls.methods.map((m) => m.selector).sort();
  assert.deepEqual(selectors, ["feedWithStore:", "loadPage:completion:", "refresh"]);
  assert.equal(cls.methods.find((m) => m.selector === "feedWithStore:")!.scope, "class");

  assert.equal(categories.length, 1);
  assert.equal(categories[0]!.name, "Analytics");
  assert.equal(categories[0]!.onClass, "BWFeedViewController");
  assert.equal(categories[0]!.methods[0]!.via, "Analytics");
});

test("a forward @class declaration is not treated as an interface", () => {
  const { classes } = parseObjCFile("BWFeedViewController.h", HEADER);
  assert.ok(!classes.some((c) => c.name === "BWUser"));
});

test("imports are separated into local and system", () => {
  const { record } = parseObjCFile("BWFeedViewController.h", HEADER);
  const local = record.imports.filter((i) => !i.system).map((i) => i.target);
  const system = record.imports.filter((i) => i.system).map((i) => i.target);
  assert.deepEqual(local, ["BWDataStore.h"]);
  assert.deepEqual(system, ["UIKit/UIKit.h"]);
});

test("commented-out methods are not indexed", () => {
  const { classes } = parseObjCFile("BWFeedViewController.m", IMPL);
  const selectors = classes[0]!.methods.map((m) => m.selector);
  assert.ok(!selectors.includes("commentedOutMethod"));
  assert.deepEqual(selectors.sort(), ["handleRefresh:", "refresh"]);
});

test("dynamic references are found, and selector text inside a string is not a reference", () => {
  const { dynamicRefs } = parseObjCFile("BWFeedViewController.m", IMPL);
  const symbols = dynamicRefs.map((r) => r.symbol);

  assert.ok(symbols.includes("handleRefresh:"), "target/action selector");
  assert.ok(symbols.includes("loadPage:completion:"), "performSelector target");
  assert.ok(symbols.includes("BWLegacyLoader"), "NSClassFromString");
  assert.ok(symbols.includes("pageIndex"), "KVC key");

  assert.ok(
    !symbols.includes("notARealReference"),
    "a selector-shaped string literal must not be reported as a reference",
  );

  assert.ok(dynamicRefs.some((r) => r.kind === "target-action"));
  assert.ok(dynamicRefs.some((r) => r.kind === "NSClassFromString"));
  assert.ok(dynamicRefs.some((r) => r.kind === "kvc"));
});

test("line numbers point at the real declarations", () => {
  const { classes } = parseObjCFile("BWFeedViewController.h", HEADER);
  const cls = classes[0]!;
  const line = cls.interfaceLoc!.line;
  assert.equal(HEADER.split("\n")[line - 1]!.includes("@interface BWFeedViewController"), true);
});
