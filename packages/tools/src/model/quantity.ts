// ─── Quantities: the unit table read from the library source ─────────────────
//
// The algebra is in quantity-core.ts (browser-safe). This module is the part that
// reads the library the package ships: the vendored SysML v2 Release's
// `SIPrefixes.sysml` and `SI.sysml`, never a table written here.
// ─────────────────────────────────────────────────────────────────────────────

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseQuantity as parseWith, readUnitTable, unitTableToDTO, type Quantity, type UnitTable, type UnitTableDTO } from './quantity-core.js';
import type { UnitSymbolsDTO } from './quantity-format.js';

export { looksLikeQuantity, readUnitTable, type Quantity, type UnitTable, type UnitTableDTO } from './quantity-core.js';

const LIBRARY = join('corpus', 'sysml-v2-release', 'sysml.library', 'Domain Libraries', 'Quantities and Units');

/** The library directory the factors are read from, found from this module up to the package root. */
function libraryDirectory(): string {
    let dir = dirname(fileURLToPath(import.meta.url));
    for (let i = 0; i < 8; i++, dir = resolve(dir, '..')) {
        const candidate = join(dir, LIBRARY);
        if (existsSync(join(candidate, 'SI.sysml'))) return candidate;
    }
    throw new Error(`The unit library (${LIBRARY}) is not in this installation, so a quantity cannot be read as a number.`);
}

let table: UnitTable | undefined;

/** The unit table of the shipped library, read on first use. */
export function unitTable(): UnitTable {
    if (!table) {
        const dir = libraryDirectory();
        table = readUnitTable(readFileSync(join(dir, 'SIPrefixes.sysml'), 'utf8'), readFileSync(join(dir, 'SI.sysml'), 'utf8'));
    }
    return table;
}

/** The symbols of the library's prefixes and units. */
export function unitSymbols(): UnitSymbolsDTO {
    return unitTable().symbols;
}

/** The text as a quantity in base units (see quantity-core.ts), against the shipped library by default. */
export function parseQuantity(text: string, units: UnitTable = unitTable()): Quantity | undefined {
    return parseWith(text, units);
}

/** The table as data for the model to ship, or undefined where this installation has no copy of the library. */
export function libraryUnitTable(): UnitTableDTO | undefined {
    try { return unitTableToDTO(unitTable()); } catch { return undefined; }
}

/** A quantity value type of the library: the unit it is measured in by reference, and that unit's dimension. */
export interface QuantityValueType {
    /** The unit a value of this type is stated in when nothing else is chosen: the first unit of its unit type. */
    unit: string;
    /** The powers of the base units, the same for every unit a value of this type may be written in. */
    powers: Record<string, number>;
}

let valueTypes: Map<string, QuantityValueType> | undefined;

/**
 * The library's scalar quantity value types (`DurationValue`, `MassValue`, …), by name, each with its reference
 * unit and dimension. Read from the ISQ files of the shipped library: `attribute def X :> ScalarQuantityValue` with
 * `mRef: <Unit type>`, and the SI unit declared with that unit type. Never a table written here.
 */
export function quantityValueTypes(): ReadonlyMap<string, QuantityValueType> {
    if (valueTypes) return valueTypes;
    const found = new Map<string, QuantityValueType>();
    try {
        const dir = libraryDirectory();
        const si = readFileSync(join(dir, 'SI.sysml'), 'utf8');
        const unitOfType = new Map<string, string>();
        for (const m of si.matchAll(/attribute\s+(?:<([^>]+)>\s*)?('[^']+'|\w+)\s*:\s*(\w+Unit)\b/g)) {
            if (!unitOfType.has(m[3])) unitOfType.set(m[3], (m[1] ?? m[2]).replace(/^'|'$/g, ''));
        }
        const units = unitTable().units;
        for (const file of readdirSync(dir).filter(name => /^ISQ.*\.sysml$/.test(name))) {
            const text = readFileSync(join(dir, file), 'utf8');
            for (const head of text.matchAll(/attribute\s+def\s+(\w+)\s*:>\s*ScalarQuantityValue\s*\{/g)) {
                let depth = 1, at = head.index! + head[0].length;
                const start = at;
                for (; at < text.length && depth > 0; at++) depth += text[at] === '{' ? 1 : text[at] === '}' ? -1 : 0;
                const mRef = /mRef\s*:\s*(\w+)/.exec(text.slice(start, at));
                const unit = mRef && unitOfType.get(mRef[1]);
                const dimensioned = unit ? units.get(unit) : undefined;
                if (unit && dimensioned) found.set(head[1], { unit, powers: Object.fromEntries(dimensioned.powers) });
            }
        }
    } catch { /* no library in this installation: no quantity is recognised, and values stay text */ }
    valueTypes = found;
    return found;
}
