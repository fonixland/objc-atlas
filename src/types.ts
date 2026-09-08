/** Core data model for an indexed Objective-C codebase. */

export interface SourceLoc {
  /** Path relative to the index root. */
  file: string;
  /** 1-based line number. */
  line: number;
}

export type MethodScope = "instance" | "class";

export interface MethodDecl {
  /** Full Objective-C selector, e.g. "tableView:cellForRowAtIndexPath:". */
  selector: string;
  scope: MethodScope;
  returnType: string;
  loc: SourceLoc;
  /** Category name, when the method reaches the class through a category. */
  via?: string;
}

export interface PropertyDecl {
  name: string;
  type: string;
  attributes: string[];
  loc: SourceLoc;
}

export interface ClassDecl {
  name: string;
  superclass?: string;
  /** Protocols declared on the main @interface only. */
  protocols: string[];
  interfaceLoc?: SourceLoc;
  implementationLoc?: SourceLoc;
  methods: MethodDecl[];
  properties: PropertyDecl[];
  ivars: string[];
  /** Names of categories and class extensions declared on this class. */
  categories: string[];
  /** True when any part of the class lives in a .mm translation unit. */
  isObjCpp: boolean;
}

export interface CategoryDecl {
  /** Category name; empty string for an anonymous class extension. */
  name: string;
  onClass: string;
  protocols: string[];
  loc: SourceLoc;
  methods: MethodDecl[];
  /** True when onClass has no @interface anywhere in the index. */
  onExternalClass: boolean;
}

export interface ProtocolDecl {
  name: string;
  protocols: string[];
  loc: SourceLoc;
  methods: MethodDecl[];
}

export interface ImportRef {
  /** Header as written, e.g. "Foo.h" or "UIKit/UIKit.h". */
  target: string;
  /** True for angle-bracket (framework) imports. */
  system: boolean;
  line: number;
}

export interface FileRecord {
  path: string;
  ext: string;
  lines: number;
  imports: ImportRef[];
  /** Number of #define directives — a rough macro-density signal. */
  macroCount: number;
}

export type DynamicRefKind =
  | "selector-literal"
  | "performSelector"
  | "respondsToSelector"
  | "NSSelectorFromString"
  | "NSClassFromString"
  | "kvc"
  | "target-action";

/**
 * A reference that resolves at runtime rather than compile time. These are the
 * references that break silently during a rename or a Swift migration, and the
 * reason naive dead-code detection is unsound on Objective-C.
 */
export interface DynamicRef {
  kind: DynamicRefKind;
  /** Selector, class name, or key as written at the call site. */
  symbol: string;
  loc: SourceLoc;
}

export interface CodebaseIndex {
  root: string;
  createdAt: string;
  files: FileRecord[];
  classes: Record<string, ClassDecl>;
  categories: CategoryDecl[];
  protocols: Record<string, ProtocolDecl>;
  dynamicRefs: DynamicRef[];
  swiftFiles: string[];
  /**
   * Class names referenced by `customClass` in .xib / .storyboard files. These
   * are instantiated by the nib loader with no source-level reference, so they
   * must never be reported as dead code.
   */
  ibClasses: string[];
  /**
   * Class names appearing in Info.plist values — NSPrincipalClass,
   * WKExtensionDelegateClassName, NSExtensionPrincipalClass and friends. The
   * system instantiates these by name at launch, so they have no source
   * reference either.
   */
  plistClasses: string[];
  /**
   * True when a prefix header (.pch) or umbrella header is present, which means
   * headers may be imported transitively and the import graph understates use.
   */
  hasUmbrellaHeaders: boolean;
  /** Files skipped because they exceeded the size ceiling. */
  skipped: string[];
}

export interface ParsedFile {
  record: FileRecord;
  classes: ClassDecl[];
  categories: CategoryDecl[];
  protocols: ProtocolDecl[];
  dynamicRefs: DynamicRef[];
}
