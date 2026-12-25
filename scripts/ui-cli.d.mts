export declare const DEFAULT_ROOT: string;

export interface CliCommandDef {
  name: string;
  description: string;
  flags: string[];
}

export interface CliSchema {
  bin: string;
  script: string;
  commands: CliCommandDef[];
}

export declare const CLI_SCHEMA: CliSchema;

export declare function extractManifestAndScores(rootAbs?: string): {
  manifest: Record<string, any>;
  scores: Record<string, any>;
};

export declare function buildArtifacts(
  rootAbs?: string,
  options?: { check?: boolean },
): {
  ok: boolean;
  drifted?: string[];
  written?: string[];
  manifest: Record<string, any>;
  scores: Record<string, any>;
};

export declare function loadOrBuildManifest(rootAbs?: string): Record<string, any>;
export declare function loadOrBuildScores(rootAbs?: string): Record<string, any>;
export declare function searchArtifacts(
  manifest: Record<string, any>,
  query: string,
): { query: string; count: number; results: Array<Record<string, any>> };
export declare function getDocsTopic(
  manifest: Record<string, any>,
  topic?: string,
): { topic: string; title: string; content: string } | null;
export declare function renderThemeCss(skin: Record<string, any>): string;
export declare function extractCodeBlock(markdown: string, lang?: string): string | null;
export declare function runInit(rootAbs?: string): {
  ok: boolean;
  results: Array<{ file: string; status: string }>;
};
export declare function runDoctor(
  rootAbs?: string,
  options?: { updateBaseline?: boolean },
): {
  ok: boolean;
  checks: Array<{ name: string; ok: boolean; detail: string }>;
  metrics: Record<string, number>;
  baseline: Record<string, number>;
};
export declare function runCli(argv?: string[], rootAbs?: string): number;
