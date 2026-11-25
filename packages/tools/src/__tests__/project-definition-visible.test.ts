// An interface typed by a project definition is written with the definition's short name wherever that name
// resolves: inside the definition's own package, or in a one-package file that imports it.

import { describe, expect, it } from 'vitest';
import { projectDefinitionVisible } from '../server/package-source.js';

describe('naming a project definition from where a declaration is written', () => {
    it('is short inside the package that declares it', () => {
        expect(projectDefinitionVisible('drives::ServoLink', 'drives::Arm', 'package drives {}')).toBe(true);
        expect(projectDefinitionVisible('drives::ServoLink', 'drives::Arm::wrist', '')).toBe(true);
    });

    it('is short in a one-package file that imports it or its package', () => {
        expect(projectDefinitionVisible('drives::ServoLink', 'cell::Cell', 'package cell {\n    private import drives::*;\n}')).toBe(true);
        expect(projectDefinitionVisible('drives::ServoLink', 'cell::Cell', 'package cell {\n    import drives::ServoLink;\n}')).toBe(true);
    });

    it('stays qualified anywhere else', () => {
        expect(projectDefinitionVisible('drives::ServoLink', 'cell::Cell', 'package cell {\n    import memo::*;\n}')).toBe(false);
        // A package whose name only starts the same is another package.
        expect(projectDefinitionVisible('drives::ServoLink', 'drivesExtra::Arm', 'package drivesExtra {}')).toBe(false);
        expect(projectDefinitionVisible('drives::ServoLink', 'cell::Cell', 'package cell {\n    import drives::*;\n}\npackage other {}')).toBe(false);
        expect(projectDefinitionVisible('drives::ServoLink', 'cell::Cell', 'package cell {\n    import drives::Other;\n}')).toBe(false);
    });
});
