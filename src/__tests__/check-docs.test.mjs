// @vitest-environment node
// The documentation check (scripts/check-docs.mjs): what it must catch and what it must allow.
// Run with `npm test`.
import { describe, expect, it } from 'vitest';

import { checkSource } from '../../scripts/check-docs.mjs';

/** Names reported as undocumented for `source` at `path`. */
const missing = (path, source) => checkSource(path, source).missing.map((item) => item.name);

describe('TypeScript and JavaScript', () => {
  it('reports declarations, members and product constants without a doc comment', () => {
    const source = `
const limit = 1;
export function run() {}
class Box { size = 1; open() {} }
interface Shape { side: number }
type Id = string;
// A line comment is not documentation.
const later = () => {};
`;
    expect(missing('src/a.ts', source)).toEqual(['limit', 'run', 'Box', 'size', 'open', 'Shape', 'side', 'Id', 'later']);
  });

  it('accepts doc comments and ignores locals', () => {
    const source = `/** Runs. */
export function run() {
  const local = 1;
  return local;
}
`;
    expect(missing('src/a.ts', source)).toEqual([]);
  });

  it('requires a header on scripts but not a comment on their plain constants', () => {
    expect(missing('scripts/a.mjs', 'const root = 1;\n')).toEqual(['header comment']);
    expect(missing('scripts/a.mjs', '// What it does.\nconst root = 1;\n')).toEqual([]);
  });
});

describe('Swift, Kotlin and Java', () => {
  it('reports undocumented types, members and private properties, but not locals', () => {
    const swift = `final class Bridge {
    private var emit: Int?
    func send() {
        let local = "}"
    }
}
`;
    expect(missing('ios/Sources/A.swift', swift)).toEqual(['Bridge', 'emit', 'send']);

    const kotlin = `/** Doc. */
class Presenter(private val sdk: Sdk) {
    private var handle: Handle? = null

    private companion object {
        const val CODE = "X"
    }

    fun go() {
        val local = 1
    }
}
`;
    expect(missing('android/src/main/A.kt', kotlin)).toEqual(['handle', 'object', 'CODE', 'go']);

    const java = `public class Main extends Base {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
    }
}
`;
    expect(missing('app/Main.java', java)).toHaveLength(2);
  });

  it('accepts doc comments above annotations', () => {
    const kotlin = `/** Doc. */
class A {
    /**
     * Doc.
     */
    @Suppress("x")
    fun go() {}
}
`;
    expect(missing('android/src/main/A.kt', kotlin)).toEqual([]);
  });

  it('exempts test functions only', () => {
    const kotlin = `/** Doc. */
class ATest {
    @Test
    @Suppress("x")
    fun worksWhenAsked() {}

    fun helper() {}
}
`;
    expect(missing('android/src/test/ATest.kt', kotlin)).toEqual(['helper']);
  });

  it('fails when braces do not balance, since declarations could be skipped', () => {
    expect(missing('ios/Sources/A.swift', '/// Doc.\nclass A {\n')).toEqual(['unbalanced braces: not checked']);
  });
});

describe('headers and generated files', () => {
  it('requires a comment before the first step of a Maestro flow', () => {
    expect(missing('.maestro/a.yaml', 'appId: x\n---\n- tapOn: a\n# late\n')).toEqual(['header comment']);
    expect(missing('.maestro/a.yaml', 'appId: x\n---\n# What it checks.\n- tapOn: a\n')).toEqual([]);
  });

  it('skips files the Capacitor CLI writes', () => {
    expect(missing('example-app/android/app/capacitor.build.gradle', 'android {}\n')).toEqual([]);
  });
});
