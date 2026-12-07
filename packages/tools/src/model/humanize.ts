/**
 * Default human-readable display label derived from a SysML identifier when
 * `@MemoIdentity { :>> label = ...; }` is omitted: splits camelCase,
 * PascalCase, and snake_case boundaries while preserving acronyms (`CAN`,
 * `FPGA`, `OTS`, `RTOS`, `SBOM`, `SOUP`, `UI`).
 */
export function humanizeIdentifier(
    name: string,
    options?: { stripPrefix?: RegExp; sentenceCase?: boolean },
): string {
    const stripped = options?.stripPrefix ? name.replace(options.stripPrefix, '') : name;
    const words = stripped
        .replace(/[_-]+/g, ' ')
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    if (words.length === 0) return name;
    if (!options?.sentenceCase) return words.join(' ');
    return words.map((word, index) => {
        if (/^[A-Z0-9]{2,}$/.test(word)) return word;
        if (index === 0) return word[0].toUpperCase() + word.slice(1).toLowerCase();
        return word.toLowerCase();
    }).join(' ');
}
