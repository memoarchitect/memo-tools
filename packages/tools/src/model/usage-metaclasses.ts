import type { MemoConstruct } from './semantic.js';

/** The construct the builder keeps each SysML usage metaclass as, for the usages it holds as elements. */
export const USAGE_CONSTRUCTS: Readonly<Record<string, MemoConstruct>> = {
    PartUsage: 'part',
    RequirementUsage: 'requirement',
    ItemUsage: 'item',
    UseCaseUsage: 'use case',
    VerificationCaseUsage: 'verification',
    StateUsage: 'state',
    PortUsage: 'port',
    ViewUsage: 'view',
    ConcernUsage: 'concern',
};

/**
 * Every usage metaclass with the constructs of its usages. An untyped usage takes its metaclass as its kind; a
 * typed one takes its type's, and is still a usage of that metaclass. A calculation usage is an action usage, and
 * the builder keeps both as `action`; an interface usage is a connection usage.
 */
export const USAGE_METACLASSES: Readonly<Record<string, readonly MemoConstruct[]>> = {
    ...Object.fromEntries(Object.entries(USAGE_CONSTRUCTS).map(([metaclass, construct]) => [metaclass, [construct]])),
    ActionUsage: ['action'],
    ConnectionUsage: ['connection', 'interface'],
    InterfaceUsage: ['interface'],
};
