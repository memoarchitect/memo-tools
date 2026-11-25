// ─── Package write-back ──────────────────────────────────────────────────────
//
// Containment in MEMO is package membership. A container in an Architect
// explorer is therefore a SysML `package` declaration in project source, and
// creating, renaming, deleting or moving into one is a source edit — not a
// directory on disk, and not an attribute on a placeholder element.
//
// Every operation here follows the same discipline as ./persistor.ts: locate
// the declaration by parsing (never by matching its name in the file text),
// splice one range, parse the result before it reaches disk, and write
// atomically. A package is addressed by its **qualified name** rather than by
// an IR identity because the IR does not ingest package declarations — it walks
// through them — so there is no identity to quote. A qualified name is a real
// address for the same reason the model uses it: two packages cannot share one.
//
// What these operations deliberately do NOT do is update references. Renaming
// or deleting a package changes the qualified name of everything it declares,
// and rewriting every reference needs workspace-wide name resolution — the
// linker, which does not exist yet. The caller is told so, in the same words
// the element rename uses, rather than being handed a broken model presented as
// a successful edit. The one exception is placing a part under another: the
// model already says which declarations name it, so each is re-pointed.
// ─────────────────────────────────────────────────────────────────────────────

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    requireIrIdentity,
    StaleIrIdentityError,
    type IrIdentityIndex,
} from '../model/ir-identity.js';
import { commitSource } from './persistor.js';
import {
    dedent, insertIntoBody, insertIntoContainer, locateContainers, locatePackages, removedLine, removeLine, spliceIndented,
} from './package-source.js';
import { outlineNodes, spliceOutline, type SourceOutline } from '../authoring/source-outline.js';
import type { OutlineSource } from '../authoring/outline-source.js';
import { resolveOutlineIdentity } from '../authoring/outline-identity.js';
import { rewriteReferences } from '../serializer/element-reference.js';

/**
 * Why a package rename or delete is only a text edit.
 *
 * Said once here so every surface says the same thing, and phrased as what was
 * *not* done: the edit succeeded, and the references it invalidated are the
 * caller's to fix until the linker can do it.
 */
export const PACKAGE_EDIT_IS_TEXT_ONLY =
    'This edits the package declaration only. MEMO cannot yet update qualified names that refer to it or to '
    + 'anything it declares — that needs cross-file name resolution — so those references will not resolve '
    + 'until you update them by hand.';

export const PACKAGE_CONTENTS_DELETED =
    'The package and everything it declared were removed from this file. References to them from other files '
    + 'were not changed and will no longer resolve until you remove or update them.';

export interface PackageWriteResult {
    success: boolean;
    /** Project-relative files this operation wrote. */
    filePaths: string[];
    /** Qualified name of the package the operation produced or acted on. */
    qualifiedName?: string;
    /** Advisory notes about a write that succeeded. */
    warnings?: { code: 'package-edit-is-text-only' | 'package-contents-deleted'; message: string }[];
    error?: string;
    /** Set when the failure was a stale element identity, so callers can say so. */
    stale?: boolean;
}

/** Names MEMO will write into source. Anything else is refused, not escaped. */
const PACKAGE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Declare a new package.
 *
 * With a parent, the package is nested inside that declaration; without one it
 * is appended at the file's top level. Nesting rather than minting a new file
 * keeps the edit to a single range in a file the caller already named — the
 * catalog's namespace-to-directory mirroring is a project layout decision, not
 * something a right-click in a tree should quietly make.
 */
export async function createPackage(
    cwd: string,
    request: { file: string; parent?: string; name: string },
    /** Outlines of the project's files, from the selected compiler. */
    outlines: OutlineSource,
): Promise<PackageWriteResult> {
    const { file, parent, name } = request;
    if (!PACKAGE_NAME.test(name)) {
        return { success: false, filePaths: [], error: `"${name}" is not a valid package name.` };
    }
    const qualifiedName = parent ? `${parent}::${name}` : name;

    const absolute = resolve(cwd, file);
    const source = existsSync(absolute) ? readFileSync(absolute, 'utf8') : '';

    // Containers, not only packages: a grouping package is declared inside a
    // usage body, so the parent named here may be the part being grouped.
    const outline = await outlineOf(outlines, file, source);
    if (typeof outline === 'string') return { success: false, filePaths: [], error: outline };
    const existing = locateContainers(outline);
    if (existing.some(pkg => pkg.isPackage && pkg.qualifiedName === qualifiedName)) {
        return { success: false, filePaths: [], error: `Package "${qualifiedName}" already exists in ${file}.` };
    }

    let updated: string;
    if (parent) {
        const target = existing.find(container => container.qualifiedName === parent);
        if (!target) {
            return { success: false, filePaths: [], error: `${file} does not declare "${parent}".` };
        }
        updated = insertIntoBody(source, target, `package ${name} {\n}\n`);
    } else {
        const separator = source && !source.endsWith('\n\n') ? (source.endsWith('\n') ? '\n' : '\n\n') : '';
        updated = `${source}${separator}package ${name} {\n}\n`;
    }

    const committed = await commitSource(absolute, file, updated, outlines);
    if (!committed.success) return { success: false, filePaths: [], error: committed.error };
    return { success: true, filePaths: [file], qualifiedName };
}

/**
 * Rename a package in place.
 *
 * Only the declared name token is replaced; members keep their positions, so
 * the operation cannot reorder or reformat a file around them.
 */
export async function renamePackage(
    cwd: string,
    request: { file: string; qualifiedName: string; name: string },
    /** Outlines of the project's files, from the selected compiler. */
    outlines: OutlineSource,
): Promise<PackageWriteResult> {
    const { file, qualifiedName, name } = request;
    if (!PACKAGE_NAME.test(name)) {
        return { success: false, filePaths: [], error: `"${name}" is not a valid package name.` };
    }

    const absolute = resolve(cwd, file);
    if (!existsSync(absolute)) return { success: false, filePaths: [], error: `${file} does not exist.` };
    const source = readFileSync(absolute, 'utf8');

    const outline = await outlineOf(outlines, file, source);
    if (typeof outline === 'string') return { success: false, filePaths: [], error: outline };
    const packages = locatePackages(outline);
    const target = packages.find(pkg => pkg.qualifiedName === qualifiedName);
    if (!target) {
        return { success: false, filePaths: [], error: `${file} does not declare package "${qualifiedName}".` };
    }
    if (target.name === name) return { success: true, filePaths: [], qualifiedName };

    const parent = parentOf(qualifiedName);
    const renamed = parent ? `${parent}::${name}` : name;
    if (packages.some(pkg => pkg.qualifiedName === renamed)) {
        return { success: false, filePaths: [], error: `Package "${renamed}" already exists in ${file}.` };
    }

    const header = source.slice(target.start, target.bodyStart);
    const match = header.match(new RegExp(`(\\bpackage\\s+)(${escapeRegExp(target.name)})\\b`));
    if (!match || match.index === undefined) {
        return { success: false, filePaths: [], error: `Could not find the declared name of "${qualifiedName}".` };
    }
    const nameStart = target.start + match.index + match[1].length;
    const updated = source.slice(0, nameStart) + name + source.slice(nameStart + target.name.length);

    const committed = await commitSource(absolute, file, updated, outlines);
    if (!committed.success) return { success: false, filePaths: [], error: committed.error };
    return {
        success: true, filePaths: [file], qualifiedName: renamed,
        warnings: [{ code: 'package-edit-is-text-only', message: PACKAGE_EDIT_IS_TEXT_ONLY }],
    };
}

/**
 * Re-parent a package: move its whole declaration under another package.
 *
 * The declaration is moved verbatim, so everything it declares moves with it —
 * which is what makes this one operation rather than a move per member. Moving
 * a package into itself or into its own descendant is refused: the result would
 * be a namespace that contains the thing containing it.
 */
export async function movePackage(
    cwd: string,
    request: {
        file: string;
        qualifiedName: string;
        /** Absent means the file's top level. */
        targetParent?: string;
        targetFile: string;
    },
    /** Outlines of the project's files, from the selected compiler. */
    outlines: OutlineSource,
): Promise<PackageWriteResult> {
    const { file, qualifiedName, targetParent, targetFile } = request;
    if (targetParent === qualifiedName || targetParent?.startsWith(`${qualifiedName}::`)) {
        return {
            success: false, filePaths: [],
            error: `"${qualifiedName}" cannot be moved into itself or into a package it declares.`,
        };
    }
    if (targetParent === parentOf(qualifiedName)) return { success: true, filePaths: [], qualifiedName };

    const absolute = resolve(cwd, file);
    const targetAbsolute = resolve(cwd, targetFile);
    if (!existsSync(absolute)) return { success: false, filePaths: [], error: `${file} does not exist.` };
    if (!existsSync(targetAbsolute)) return { success: false, filePaths: [], error: `${targetFile} does not exist.` };

    const source = readFileSync(absolute, 'utf8');
    const outline = await outlineOf(outlines, file, source);
    if (typeof outline === 'string') return { success: false, filePaths: [], error: outline };
    const target = locatePackages(outline).find(pkg => pkg.qualifiedName === qualifiedName);
    if (!target) {
        return { success: false, filePaths: [], error: `${file} does not declare package "${qualifiedName}".` };
    }
    const moved = `${target.name.split('::').pop()}`;
    const renamed = targetParent ? `${targetParent}::${moved}` : moved;

    const declaration = dedent(source.slice(target.start, target.end).replace(/\s+$/, ''));
    const removed = removedLine(source, target.start, target.end);
    const withoutPackage = removeLine(source, target.start, target.end);

    const sameFile = absolute === targetAbsolute;
    const targetSource = sameFile ? withoutPackage : readFileSync(targetAbsolute, 'utf8');
    // The same file's outline follows the removal; another file's is its own.
    const targetOutline = sameFile
        ? spliceOutline(outline, removed.from, removed.to, '')
        : await outlineOf(outlines, targetFile, targetSource);
    if (typeof targetOutline === 'string') return { success: false, filePaths: [], error: targetOutline };

    let updatedTarget: string;
    if (targetParent) {
        const parent = locatePackages(targetOutline).find(pkg => pkg.qualifiedName === targetParent);
        if (!parent) {
            return { success: false, filePaths: [], error: `${targetFile} does not declare package "${targetParent}".` };
        }
        updatedTarget = insertIntoBody(targetSource, parent, `${declaration}\n`);
    } else {
        const separator = targetSource.endsWith('\n') ? '' : '\n';
        updatedTarget = `${targetSource}${separator}${declaration}\n`;
    }

    const warnings = [{ code: 'package-edit-is-text-only' as const, message: PACKAGE_EDIT_IS_TEXT_ONLY }];
    if (sameFile) {
        const committed = await commitSource(absolute, file, updatedTarget, outlines);
        if (!committed.success) return { success: false, filePaths: [], error: committed.error };
        return { success: true, filePaths: [file], qualifiedName: renamed, warnings };
    }

    const committedTarget = await commitSource(targetAbsolute, targetFile, updatedTarget, outlines);
    if (!committedTarget.success) return { success: false, filePaths: [], error: committedTarget.error };
    const committedSource = await commitSource(absolute, file, withoutPackage, outlines);
    if (!committedSource.success) {
        return {
            success: false, filePaths: [targetFile],
            error: `${committedSource.error} "${qualifiedName}" is now declared in both ${file} and ${targetFile}; `
                + 'remove the one you do not want.',
        };
    }
    return { success: true, filePaths: [targetFile, file], qualifiedName: renamed, warnings };
}

/**
 * Remove a package declaration, keeping everything it declares.
 *
 * The members are lifted into the enclosing scope rather than deleted: emptying
 * a container is a containment change, and silently deleting a subtree of the
 * model because someone removed a folder would be the most expensive possible
 * reading of that gesture.
 */
export async function deletePackage(
    cwd: string,
    request: { file: string; qualifiedName: string },
    /** Outlines of the project's files, from the selected compiler. */
    outlines: OutlineSource,
): Promise<PackageWriteResult> {
    const { file, qualifiedName } = request;
    const absolute = resolve(cwd, file);
    if (!existsSync(absolute)) return { success: false, filePaths: [], error: `${file} does not exist.` };
    const source = readFileSync(absolute, 'utf8');

    const outline = await outlineOf(outlines, file, source);
    if (typeof outline === 'string') return { success: false, filePaths: [], error: outline };
    const target = locatePackages(outline).find(pkg => pkg.qualifiedName === qualifiedName);
    if (!target) {
        return { success: false, filePaths: [], error: `${file} does not declare package "${qualifiedName}".` };
    }
    if (!parentOf(qualifiedName)) {
        return {
            success: false, filePaths: [],
            error: `"${qualifiedName}" is a top-level package; removing it would leave its members with no `
                + 'namespace. Move or delete its contents first.',
        };
    }

    const body = source.slice(target.bodyStart, target.bodyEnd);
    const lifted = dedent(body.replace(/^\n/, '').replace(/\s+$/, ''));
    const updated = lifted
        ? spliceIndented(source, target.start, target.end, lifted)
        : removeLine(source, target.start, target.end);

    const committed = await commitSource(absolute, file, updated, outlines);
    if (!committed.success) return { success: false, filePaths: [], error: committed.error };
    return {
        success: true, filePaths: [file], qualifiedName,
        ...(lifted ? { warnings: [{ code: 'package-edit-is-text-only' as const, message: PACKAGE_EDIT_IS_TEXT_ONLY }] } : {}),
    };
}

/**
 * Remove a package declaration AND everything it declares.
 *
 * `deletePackage` keeps the members on purpose: removing a folder must never
 * silently delete a subtree. This is the explicit other reading, reached only
 * by a caller that asked for the contents to go (`deleteContents`) after the
 * person saw what would be lost. It edits one declaration in one file; a
 * package spread over several files loses only the part declared in `file`.
 *
 * References to the removed members from other files are not rewritten — MEMO
 * has no cross-file name resolution to do it with — so the result carries a
 * warning that they now dangle.
 */
export async function deletePackageWithContents(
    cwd: string,
    request: { file: string; qualifiedName: string },
    /** Outlines of the project's files, from the selected compiler. */
    outlines: OutlineSource,
): Promise<PackageWriteResult> {
    const { file, qualifiedName } = request;
    const absolute = resolve(cwd, file);
    if (!existsSync(absolute)) return { success: false, filePaths: [], error: `${file} does not exist.` };
    const source = readFileSync(absolute, 'utf8');

    const outline = await outlineOf(outlines, file, source);
    if (typeof outline === 'string') return { success: false, filePaths: [], error: outline };
    const target = locatePackages(outline).find(pkg => pkg.qualifiedName === qualifiedName);
    if (!target) {
        return { success: false, filePaths: [], error: `${file} does not declare package "${qualifiedName}".` };
    }

    const committed = await commitSource(absolute, file, removeLine(source, target.start, target.end), outlines);
    if (!committed.success) return { success: false, filePaths: [], error: committed.error };
    return {
        success: true, filePaths: [file], qualifiedName,
        warnings: [{ code: 'package-contents-deleted' as const, message: PACKAGE_CONTENTS_DELETED }],
    };
}

/**
 * Move a nested declaration into a grouping package beside it.
 *
 * Addressed by qualified name rather than by IR identity, for the same reason
 * the package operations are: the IR does not ingest a declaration nested in a
 * usage body, so it has no identity to quote — and a name path IS an address,
 * because two members of one namespace cannot share a name.
 *
 * The move stays inside one file. A grouping package groups what its OWNER
 * declares, so a member arriving from another file would be a containment
 * change wearing a grouping change's clothes; `moveElementToPackage` is the
 * operation for that.
 */
export async function moveIntoGroupingPackage(
    cwd: string,
    request: { file: string; qualifiedName: string; targetPackage: string },
    /** Outlines of the project's files, from the selected compiler. */
    outlines: OutlineSource,
): Promise<PackageWriteResult> {
    const { file, qualifiedName, targetPackage } = request;
    const absolute = resolve(cwd, file);
    if (!existsSync(absolute)) return { success: false, filePaths: [], error: `${file} does not exist.` };
    const source = readFileSync(absolute, 'utf8');

    const outline = await outlineOf(outlines, file, source);
    if (typeof outline === 'string') return { success: false, filePaths: [], error: outline };
    const containers = locateContainers(outline);
    const moved = containers.find(container => container.qualifiedName === qualifiedName);
    if (!moved) {
        return { success: false, filePaths: [], error: `${file} does not declare "${qualifiedName}".` };
    }
    const target = containers.find(container => container.qualifiedName === targetPackage);
    if (!target || !target.isPackage) {
        return { success: false, filePaths: [], error: `${file} does not declare package "${targetPackage}".` };
    }
    // A declaration cannot be filed inside itself, and a package inside the
    // declaration being moved would be spliced away with it.
    if (target.start >= moved.start && target.end <= moved.end) {
        return {
            success: false, filePaths: [],
            error: `"${targetPackage}" is declared inside "${qualifiedName}"; a declaration cannot group itself.`,
        };
    }

    const declaration = dedent(source.slice(moved.start, moved.end).replace(/\s+$/, ''));
    const removed = removedLine(source, moved.start, moved.end);
    const withoutElement = removeLine(source, moved.start, moved.end);
    // The removal shifted every offset after it, so the target is located
    // again in the text the insertion will actually be applied to.
    const relocated = locateContainers(spliceOutline(outline, removed.from, removed.to, ''))
        .find(container => container.qualifiedName === targetPackage);
    if (!relocated) {
        return { success: false, filePaths: [], error: `Removing "${qualifiedName}" would leave "${targetPackage}" unreachable.` };
    }
    const updated = insertIntoBody(withoutElement, relocated, `${declaration}\n`);

    const committed = await commitSource(absolute, file, updated, outlines);
    if (!committed.success) return { success: false, filePaths: [], error: committed.error };
    return { success: true, filePaths: [file], qualifiedName: targetPackage };
}

/**
 * Move one element's declaration into another package.
 *
 * The declaration text is moved verbatim — this is a containment change, not a
 * rewrite, so nothing the user authored inside the declaration is regenerated.
 * The element is addressed by IR identity, exactly as an update is, so a move
 * made against a stale revision fails loudly instead of cutting whatever now
 * occupies that position.
 */
export async function moveElementToPackage(
    cwd: string,
    request: {
        elementId: string;
        irIdentity: string;
        sourceFile: string;
        targetFile: string;
        /** Absent means the file's top level. */
        targetPackage?: string;
    },
    index: IrIdentityIndex,
    /** Outlines of the project's files, from the selected compiler. */
    outlines: OutlineSource,
): Promise<PackageWriteResult> {
    const { elementId, irIdentity, sourceFile, targetFile, targetPackage } = request;
    const sourceAbsolute = resolve(cwd, sourceFile);
    const targetAbsolute = resolve(cwd, targetFile);
    if (!existsSync(sourceAbsolute)) return { success: false, filePaths: [], error: `${sourceFile} does not exist.` };
    if (!existsSync(targetAbsolute)) return { success: false, filePaths: [], error: `${targetFile} does not exist.` };

    const source = readFileSync(sourceAbsolute, 'utf8');
    let located: { start: number; end: number; outline: SourceOutline };
    try {
        located = await locateByIdentity(sourceFile.replaceAll('\\', '/'), source, index, irIdentity, elementId, outlines);
    } catch (e) {
        if (e instanceof StaleIrIdentityError) return { success: false, filePaths: [], stale: true, error: e.message };
        return { success: false, filePaths: [], error: String(e) };
    }

    const declaration = dedent(source.slice(located.start, located.end).replace(/\s+$/, ''));
    const removed = removedLine(source, located.start, located.end);
    const withoutElement = removeLine(source, located.start, located.end);

    // A move within one file is one edit to one string. Splitting it into a
    // remove and an insert against the original offsets would place the second
    // splice using positions the first one invalidated.
    const sameFile = sourceAbsolute === targetAbsolute;
    const targetSource = sameFile ? withoutElement : readFileSync(targetAbsolute, 'utf8');

    let updatedTarget: string;
    if (targetPackage) {
        const targetOutline = sameFile
            ? spliceOutline(located.outline, removed.from, removed.to, '')
            : await outlineOf(outlines, targetFile, targetSource);
        if (typeof targetOutline === 'string') return { success: false, filePaths: [], error: targetOutline };
        const target = locatePackages(targetOutline).find(pkg => pkg.qualifiedName === targetPackage);
        if (!target) {
            return { success: false, filePaths: [], error: `${targetFile} does not declare package "${targetPackage}".` };
        }
        updatedTarget = insertIntoBody(targetSource, target, `${declaration}\n`);
    } else {
        const separator = targetSource.endsWith('\n') ? '' : '\n';
        updatedTarget = `${targetSource}${separator}${declaration}\n`;
    }

    if (sameFile) {
        const committed = await commitSource(targetAbsolute, targetFile, updatedTarget, outlines);
        if (!committed.success) return { success: false, filePaths: [], error: committed.error };
        return { success: true, filePaths: [targetFile], qualifiedName: targetPackage };
    }

    // Across files, the destination is written first: if it fails, the source
    // file still holds the only copy of the declaration. The reverse order can
    // lose it outright.
    const committedTarget = await commitSource(targetAbsolute, targetFile, updatedTarget, outlines);
    if (!committedTarget.success) return { success: false, filePaths: [], error: committedTarget.error };
    const committedSource = await commitSource(sourceAbsolute, sourceFile, withoutElement, outlines);
    if (!committedSource.success) {
        return {
            success: false, filePaths: [targetFile],
            error: `${committedSource.error} "${elementId}" is now declared in both ${sourceFile} and ${targetFile}; `
                + 'remove the one you do not want.',
        };
    }
    return { success: true, filePaths: [targetFile, sourceFile], qualifiedName: targetPackage };
}

/** A dependency declaration, named or not, with any metadata prefixed (`#Refines dependency x from a to b`). */
const DEPENDENCY = /^\s*(?:#\w+\s+)*dependency\b/;

/** A declaration that names the element being moved: a relationship's range in the current revision, in UTF-8 bytes. */
export interface MovedReference {
    file: string;
    offset: number;
    length: number;
}

/**
 * Move a part's declaration into the body of the part it belongs to.
 *
 * This is how an element that sits outside its layer's tree is placed in it: the declaration is moved
 * verbatim, as a package move is, and becomes a member of the parent. A parent written with no body
 * (`part x : T;`) is given one. The move changes the element's address, so each declaration that names
 * it (`references`) is re-pointed to its new path, and its id is rewritten wherever a view quotes it.
 * A reference that cannot be re-pointed refuses the move. Every file is checked together and written
 * all or none.
 */
export async function moveElementIntoPart(
    cwd: string,
    request: {
        elementId: string;
        irIdentity: string;
        sourceFile: string;
        targetFile: string;
        /** The parent part's qualified name, as the file declares it. */
        targetPart: string;
        /** The element's address once moved, as a reference writes it (`pkg::device.sensors.sensor`). */
        newPath?: string;
        /** The element's id once moved (`pkg::device::sensors::sensor`). */
        newId?: string;
        /** The declarations that name the element, in the current revision. */
        references?: readonly MovedReference[];
        /** Project files that may quote the element's id, such as views. */
        idFiles?: readonly string[];
        /**
         * The new parent is, or is inside, a part definition. A package-level connector cannot reach a feature of
         * a definition (KerML validateConnectorTypeFeaturing, SysML 2.0 §7.15.2), so a package-level statement
         * that names the element moves into the parent with it and names the element from there.
         */
        intoDefinition?: boolean;
    },
    index: IrIdentityIndex,
    outlines: OutlineSource,
): Promise<PackageWriteResult> {
    const { elementId, irIdentity, sourceFile, targetFile, targetPart } = request;
    const sourceAbsolute = resolve(cwd, sourceFile);
    const targetAbsolute = resolve(cwd, targetFile);
    if (!existsSync(sourceAbsolute)) return { success: false, filePaths: [], error: `${sourceFile} does not exist.` };
    if (!existsSync(targetAbsolute)) return { success: false, filePaths: [], error: `${targetFile} does not exist.` };

    // Every file the move touches, read once: what it was is what the write is checked against.
    const original = new Map<string, string>();
    const read = (file: string) => original.get(file) ?? original.set(file, readFileSync(resolve(cwd, file), 'utf8')).get(file)!;
    const source = read(sourceFile);
    let located: { start: number; end: number; outline: SourceOutline };
    try {
        located = await locateByIdentity(sourceFile.replaceAll('\\', '/'), source, index, irIdentity, elementId, outlines);
    } catch (e) {
        if (e instanceof StaleIrIdentityError) return { success: false, filePaths: [], stale: true, error: e.message };
        return { success: false, filePaths: [], error: String(e) };
    }

    // Re-point what names the element, before anything moves, against the text the ranges were taken from.
    // A declaration inside the element moves with it and names it as before; one inside another is
    // rewritten with its container.
    const name = elementId.split('::').at(-1)!;
    // A compiled range counts UTF-8 bytes, as the handoff does; the text here is characters.
    const byteAt = (text: string, offset: number) => Buffer.byteLength(text.slice(0, offset), 'utf8');
    const moved = { start: byteAt(source, located.start), end: byteAt(source, located.end) };
    const references = (request.references ?? []).filter(reference => !(reference.file === sourceFile
        && reference.offset >= moved.start && reference.offset + reference.length <= moved.end));
    const outermost = references.filter(reference => !references.some(other => other !== reference && other.file === reference.file
        && other.offset <= reference.offset && other.offset + other.length >= reference.offset + reference.length
        && (other.offset !== reference.offset || other.length !== reference.length)));
    const rewrites: { file: string; from: string; to: string }[] = [];
    const relocated: string[] = [];
    // The declarations a reference is written inside, by the outline of its file as it is now.
    const enclosing = async (reference: MovedReference) => {
        const text = read(reference.file);
        const outline = await outlineOf(outlines, reference.file.replaceAll('\\', '/'), text);
        if (typeof outline === 'string') return undefined;
        return [...outlineNodes(outline)].filter(node => byteAt(text, node.start) <= reference.offset
            && reference.offset + reference.length <= byteAt(text, node.end));
    };
    // Whether a reference is written inside a definition.
    const insideDefinition = async (reference: MovedReference): Promise<boolean> =>
        (await enclosing(reference))?.some(node => /Definition$/.test(node.metaclass)) ?? true;
    // The new path as read from where the reference is written: what a namespace around it already names is left off
    // (`endEffector.gripperDrive` inside `ArmSystem`, not `Arm::ArmSystem::endEffector.gripperDrive`).
    const pathFrom = async (reference: MovedReference, path: string): Promise<string> => {
        const around = (await enclosing(reference)) ?? [];
        const within = around.map(node => node.key).filter(key => key && path.startsWith(`${key}::`))
            .sort((a, b) => b.length - a.length)[0];
        return within ? path.slice(within.length + 2) : path;
    };
    for (const reference of outermost) {
        if (!request.newPath) return { success: false, filePaths: [], error: `"${name}" is named elsewhere and has no new path to name it by.` };
        if (!existsSync(resolve(cwd, reference.file))) return { success: false, filePaths: [], error: `${reference.file} does not exist.` };
        const from = Buffer.from(read(reference.file), 'utf8').subarray(reference.offset, reference.offset + reference.length).toString('utf8');
        if (rewrites.some(rewrite => rewrite.file === reference.file && rewrite.from === from)) continue;
        // A dependency's ends are qualified names, where a feature path is not written (`dependency from a::b to c`).
        const relocate = Boolean(request.intoDefinition) && !DEPENDENCY.test(from) && !await insideDefinition(reference);
        const path = DEPENDENCY.test(from) ? request.newId ?? request.newPath : relocate ? name : await pathFrom(reference, request.newPath);
        const rewritten = rewriteReferences(from, elementId, path);
        if (rewritten.count === 0 || rewritten.unwritable > 0) {
            return {
                success: false, filePaths: [],
                error: `${reference.file} names "${name}" in a way MEMO cannot re-point (${from.trim().split('\n')[0]}). Move its declaration by hand and update it.`,
            };
        }
        if (relocate) relocated.push(dedent(rewritten.text.trim()));
        rewrites.push({ file: reference.file, from, to: relocate ? '' : rewritten.text });
    }

    const declaration = dedent(source.slice(located.start, located.end).replace(/\s+$/, ''));
    const removed = removedLine(source, located.start, located.end);
    const withoutElement = removeLine(source, located.start, located.end);
    const sameFile = sourceAbsolute === targetAbsolute;
    const targetSource = sameFile ? withoutElement : read(targetFile);
    const targetOutline = sameFile
        ? spliceOutline(located.outline, removed.from, removed.to, '')
        : await outlineOf(outlines, targetFile, targetSource);
    if (typeof targetOutline === 'string') return { success: false, filePaths: [], error: targetOutline };
    // Relocated statements go in as placeholders, filled once the originals are removed: a statement that reads
    // the same in both places would otherwise be found twice.
    const placeholder = (index: number) => `/* memo-relocated-${index} */`;
    const updatedTarget = insertIntoContainer(targetSource, targetOutline, targetPart,
        [declaration, ...relocated.map((_, index) => placeholder(index)), ''].join('\n'));
    if (updatedTarget === undefined) {
        return { success: false, filePaths: [], error: `${targetFile} does not declare "${targetPart}".` };
    }

    const updated = new Map<string, string>([[targetFile, updatedTarget]]);
    if (!sameFile) updated.set(sourceFile, withoutElement);
    const current = (file: string) => updated.get(file) ?? read(file);
    // Text outside the moved declaration is unchanged by the move, so each declaration is found by what it says.
    for (const rewrite of rewrites) {
        const text = current(rewrite.file);
        const at = text.indexOf(rewrite.from);
        if (at < 0 || text.indexOf(rewrite.from, at + 1) >= 0) {
            return { success: false, filePaths: [], error: `${rewrite.file} could not be updated for the move: a declaration naming "${name}" is not where it was.` };
        }
        updated.set(rewrite.file, rewrite.to
            ? text.slice(0, at) + rewrite.to + text.slice(at + rewrite.from.length)
            : removeLine(text, at, at + rewrite.from.length));
    }
    for (const [index, statement] of relocated.entries()) {
        const text = current(targetFile);
        const at = text.indexOf(placeholder(index));
        const lead = text.slice(text.lastIndexOf('\n', at - 1) + 1, at);
        updated.set(targetFile, text.slice(0, at) + statement.split('\n').join(`\n${lead}`) + text.slice(at + placeholder(index).length));
    }
    // A view quotes ids, not paths: `"pkg::sensor"` and anything under it.
    if (request.newId && request.newId !== elementId) {
        const quoted = new RegExp(`"${elementId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=(?:::[^"]*)?")`, 'g');
        for (const file of request.idFiles ?? []) {
            if (!existsSync(resolve(cwd, file))) continue;
            const text = current(file);
            const next = text.replace(quoted, `"${request.newId}`);
            if (next !== text) updated.set(file, next);
        }
    }

    const others = new Map([...updated].filter(([file]) => file !== targetFile).map(([file, text]) => [resolve(cwd, file), text] as const));
    const expected = new Map([...updated.keys()].map(file => [resolve(cwd, file), original.get(file)] as const));
    const committed = await commitSource(targetAbsolute, targetFile, updated.get(targetFile)!, outlines, others, cwd, expected);
    if (!committed.success) return { success: false, filePaths: [], error: committed.error };
    return { success: true, filePaths: [...updated.keys()], qualifiedName: targetPart };
}

// ─── Source location ─────────────────────────────────────────────────────────

/** Source range of the declaration an identity names, in this file's text as it is now. */
async function locateByIdentity(
    file: string, source: string, index: IrIdentityIndex, identityId: string, elementId: string,
    outlines: OutlineSource,
): Promise<{ start: number; end: number; outline: SourceOutline }> {
    requireIrIdentity(index, identityId, elementId);
    let outline;
    try {
        outline = await outlines.outline(file, source);
    } catch (e) {
        throw new StaleIrIdentityError(identityId, `its file no longer compiles (${e instanceof Error ? e.message : String(e)})`);
    }
    const node = resolveOutlineIdentity(outline, identityId);
    return { start: node.start, end: node.end, outline };
}

/** A file's outline, or why there is none: a file the selected compiler rejects has nothing to edit. */
async function outlineOf(outlines: OutlineSource, file: string, source: string): Promise<SourceOutline | string> {
    try {
        return await outlines.outline(file.replaceAll('\\', '/'), source);
    } catch (e) {
        return `${file} cannot be edited: ${e instanceof Error ? e.message : String(e)}`;
    }
}

// ─── Text editing ────────────────────────────────────────────────────────────

/** Qualified name of the declaring package, or undefined at the top level. */
function parentOf(qualifiedName: string): string | undefined {
    const separator = qualifiedName.lastIndexOf('::');
    return separator === -1 ? undefined : qualifiedName.slice(0, separator);
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
