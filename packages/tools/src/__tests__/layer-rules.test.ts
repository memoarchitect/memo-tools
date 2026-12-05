// ─── The layer rules, each on a model that breaks it and one that keeps it ──
//
// Phase 14 of the architecture-views plan (§4.1 R1–R11): each rule as the
// ontology ships it, run through the CLI on two fixtures. BROKEN holds one
// deliberate defect per rule; KEPT is the same model with every defect fixed.
// A rule must flag exactly its defect in BROKEN and nothing in KEPT. Only the
// fixture's own elements are read: the example the fixture is added to has
// findings of its own. With a compiler configured (`MEMO_SYSIDE_PYTHON`, or
// the pinned OpenSysML).
// ─────────────────────────────────────────────────────────────────────────────

import { describe, expect, it } from 'vitest';
import { rulesCompilers, validateWithFixture, type RuleReport } from './helpers/rule-fixture.js';

type Finding = RuleReport['violations'][number] & { fix?: string };

const F = 'memo_architecture_functional_functions';

/** Functions under one root; a flow whose steps are written both ways (typed, and by subsetting alone). */
const functional = (kept: boolean) => `
    action p14Root : ${F}::SystemFunction {
        action fnSense : ${F}::SystemFunction;
        action fnStop : ${F}::SystemFunction { attribute :>> criticality = CriticalityKind::high; }
        ${kept ? '' : `action fnLoose : ${F}::SystemFunction;`}
        action p14Flow : ${F}::FunctionalFlow {
            perform action step1 : ${F}::SystemFunction :> p14Root.fnSense;
            perform action step2 :> p14Root.fnStop;
            perform action step3 : ${F}::SystemFunction :> p14Root.fnStop;
            first start then step1;
            first step1 then step2;
            first step2 then step3;
            first step3 then done;
        }
    }
    ${kept ? `
    verification def P14Case;
    verification vcStep2 : P14Case { subject verified : Base::Anything[*] = (p14Root.p14Flow.step2); }
    verification vcStep3 : P14Case { subject verified : Base::Anything[*] = (p14Root.p14Flow.step3); }` : ''}`;

const fixture = (kept: boolean) => `package fixture_p14 {
    private import memo::*;
    ${functional(kept)}
    port def P14Port;
    interface def P14Link { end p1 : P14Port; end p2 : P14Port; }
    port def P14HwPort :> PhysicalPort;
    interface def P14HwLink specializes PhysicalInterface { end p1 : P14HwPort; end p2 : P14HwPort; }
    part def P14System specializes memo_architecture_logical_structure::System {
        part worker : LogicalComponent { port wOut : P14Port; }
        part hub : LogicalComponent {
            port hubIn : P14Port;
            part inner : LogicalComponent { port innerIn : P14Port; }
            part relay : LogicalComponent { part deep : LogicalComponent { port deepIn : P14Port; } }
            bind hubIn = inner.innerIn;
            bind hubIn = relay.deep.deepIn;
            ${kept ? '' : 'part lonely : LogicalComponent; part strayCell : SystemOfSystems;'}
        }
        interface : P14Link connect worker.wOut to hub.hubIn;
        connect worker to hub;
        allocate p14Root.fnSense to worker;
        allocate p14Root.fnStop to worker;
    }
    // R7: a hazard reaches the system's trees through trace links. One that is only scoped to the system does not.
    item p14Hazard : Hazard;
    item p14Situation : HazardousSituation;
    connection : TracesRisk connect p14Hazard to p14Situation;
    connection : ScopedTo connect p14Hazard to p14System;
    item p14TracedHazard : Hazard;
    part p14Control : RiskControlMeasure;
    connection : Mitigates connect p14Control to p14TracedHazard;
    ${kept ? 'connection : Mitigates connect p14Control to p14Situation;' : ''}
    connection : ControlImplementedBy connect p14Control to p14Hardware.servo;
    #${F}::FunctionalRoot dependency from P14System to p14Root;
    part p14System : P14System;
    part p14Software : SoftwareSystem {
        part swA : SoftwareComponent;
        part swB : SoftwareComponent;
        ${kept ? '' : 'part strayScreen : UIElement;'}
    }
    // R10: any software element builds into a deployment unit, a runtime component as well as a module.
    part p14Image : SoftwareDeploymentUnit;
    allocation : BuildsInto allocate p14Software.swA to p14Image;
    // R9: a system of systems holds systems; a user interface holds its own elements.
    part def P14Cell specializes SystemOfSystems { part member : P14System; }
    // A virtual system names systems and virtual systems by reference; it owns no part.
    part def P123SubLine specializes VirtualSystem;
    part def P123Line specializes VirtualSystem {
        ref part member : P14System;
        ref part nested : P123SubLine;
        ${kept ? '' : 'part strayComponent : LogicalComponent; part strayOwned : P14System;'}
    }
    part p14Ui : UserInterface { part screen : UIElement { part button : UIElement; } }
    // A variant is one choice of what its variation is, not a part the variation holds.
    variation part p14Platform : P14System { variant part optionA; variant part optionB; }
    // CR-ONT-106: two systems defined in packages of their own. Kept, a system of systems uses both as
    // constituents, which are released on their own, so each keeps its own package.
    package p106a { private import memo::*; part def P106A specializes memo_architecture_logical_structure::System; }
    package p106b { private import memo::*; part def P106B specializes memo_architecture_logical_structure::System; }
    ${kept ? 'part def P106Family specializes SystemOfSystems { part a : p106a::P106A; part b : p106b::P106B; }' : ''}
    part def P14Hand :> HardwareComponent { attribute :>> patientContact = false; }
    part p14Hardware : HardwareAssembly {
        part servo : HardwareComponent { attribute :>> patientContact = false; port shaft : P14HwPort; }
        part probe : HardwareComponent {
            port tip : P14HwPort;
            attribute :>> patientContact = true;
            ${kept ? 'attribute :>> contactNature = "intact skin"; attribute :>> contactDuration = "limited";' : ''}
        }
        part board : HardwareComponent ${kept ? '{ attribute :>> patientContact = false; }' : ';'}
        part hand : P14Hand;
        ${kept ? 'interface hwLink : P14HwLink connect servo.shaft to probe.tip;' : `connection hwLink connect servo to probe;
        connect board to hand;`}
    }
    allocation : RealizedBy allocate p14System to p14Hardware;
    allocation : RealizedBy allocate p14System to p14Software;
    allocation : RealizedBy allocate p14System.worker to p14Software.swA;
    ${kept ? 'allocation : RealizedBy allocate p14System.hub to p14Software.swB;' : ''}
    allocation : RealizedBy allocate p14System.hub.relay.deep to p14Hardware.servo;
    ${kept ? `allocation : RealizedBy allocate p14System.hub.inner to p14Hardware.probe;
    allocation : RealizedBy allocate p14System.worker to p14Hardware.board;
    allocation : RealizedBy allocate p14System.worker to p14Hardware.hand;` : ''}
}
`;

/** The fix every finding of a rule offers in the fixture: one value, or undefined when it offers none. */
function fixOf(report: RuleReport, ruleId: string): string | undefined {
    const fixes = new Set((report.violations as Finding[]).filter(v => v.ruleId === ruleId && v.elementId.startsWith('fixture_p14::')).map(v => v.fix));
    expect(fixes.size).toBe(1);
    return [...fixes][0];
}

/** The short names of the fixture's own elements a rule flags, sorted. */
function flagged(report: RuleReport, ruleId: string): string[] {
    return report.violations
        .filter(v => v.ruleId === ruleId && v.elementId.startsWith('fixture_p14::'))
        .map(v => v.elementId.split('::').pop()!).sort();
}

for (const { name, flags } of rulesCompilers) {
    describe(`Layer rules, through ${name}`, () => {
        let broken: RuleReport;
        let kept: RuleReport;
        const reports = () => {
            broken ??= validateWithFixture('fixture_p14', fixture(false), flags);
            kept ??= validateWithFixture('fixture_p14', fixture(true), flags);
            return { broken, kept };
        };

        it('R1: a flow step is the function it subsets, never a function of its own', () => {
            const { broken, kept } = reports();
            // CR-MED-022: the steps are not subjects; the function nothing performs is.
            expect(flagged(broken, 'CR-MED-022')).toEqual(['fnLoose']);
            expect(fixOf(broken, 'CR-MED-022')).toBe('allocateTo');
            expect(flagged(kept, 'CR-MED-022')).toEqual([]);
            // CR-MED-023: the successions between steps are their functions'.
            expect(flagged(broken, 'CR-MED-023')).toEqual(['fnLoose']);
            expect(fixOf(broken, 'CR-MED-023')).toBeUndefined();
            expect(flagged(kept, 'CR-MED-023')).toEqual([]);
        }, 480_000);

        it('a system\'s function tree is allocated to it, and a composite component is realized through its parts', () => {
            const { broken, kept } = reports();
            // CR-MED-022: the FunctionalRoot gives the root function to the system.
            expect(flagged(broken, 'CR-MED-022')).not.toContain('p14Root');
            // CR-ONT-112: hub and relay hold parts; each part is judged on its own.
            expect(flagged(broken, 'CR-ONT-112')).toEqual(['inner', 'lonely', 'strayComponent']);
            expect(flagged(kept, 'CR-ONT-112')).toEqual([]);
            expect(fixOf(broken, 'CR-ONT-112')).toBe('realizeBy');
        }, 480_000);

        it('R2: a bind to an inner part is that part\'s connection', () => {
            const { broken, kept } = reports();
            // The R9 fixture's parts are unconnected on purpose; R2 is about the logical tree's.
            const tree = ['worker', 'hub', 'inner', 'relay', 'deep', 'lonely'];
            const ibd = (report: RuleReport) => flagged(report, 'AR-IBD-001').filter(name => tree.includes(name));
            expect(ibd(broken)).toEqual(['lonely']);
            expect(fixOf(broken, 'AR-IBD-001')).toBeUndefined();
            expect(ibd(kept)).toEqual([]);
        }, 480_000);

        it('R3: a software component traces to what it realizes, a module definition or a logical part', () => {
            const { broken, kept } = reports();
            expect(flagged(broken, 'CR-ONT-011')).toEqual(['swB']);
            expect(fixOf(broken, 'CR-ONT-011')).toBe('realizeBy');
            expect(flagged(kept, 'CR-ONT-011')).toEqual([]);
        }, 480_000);

        it('R4: unstated patient contact is a warning of its own; the contact detail is an error only when it is yes', () => {
            const { broken, kept } = reports();
            expect(flagged(broken, 'CR-ONT-032')).toEqual(['probe']);
            expect(flagged(kept, 'CR-ONT-032')).toEqual([]);
            // `hand` is the known gap below.
            const stated = (report: RuleReport) => flagged(report, 'CR-ONT-116').filter(name => name !== 'hand');
            expect(stated(broken)).toEqual(['board']);
            expect(fixOf(broken, 'CR-ONT-116')).toBe('yesNo');
            // Yes / No writes the one attribute the rule reads, named bare in its predicate.
            const unstated = (broken.violations as (Finding & { attributes?: string[] })[]).find(v => v.ruleId === 'CR-ONT-116' && v.elementId.endsWith('::board'));
            expect(unstated?.attributes).toEqual(['patientContact']);
            expect(stated(kept)).toEqual([]);
        }, 480_000);

        // Known gap (board row "A value bound on a part def does not reach its usages"): the model keeps only a
        // usage's own attribute values, so `hand : P14Hand` reads as unstated though its definition answers no.
        // Fails until the builder carries a definition's bound values to its usages.
        it.fails('R4: an answer stated on the definition is its usages\' answer', () => {
            const { kept } = reports();
            expect(flagged(kept, 'CR-ONT-116')).not.toContain('hand');
        }, 480_000);

        it('R5: an implementation item below its root realizes a logical component', () => {
            const { broken, kept } = reports();
            expect(flagged(broken, 'CR-ONT-117')).toEqual(['swB']);
            expect(flagged(broken, 'CR-ONT-118')).toEqual(['board', 'hand', 'probe']);
            expect(flagged(kept, 'CR-ONT-117')).toEqual([]);
            expect(flagged(kept, 'CR-ONT-118')).toEqual([]);
            expect(fixOf(broken, 'CR-ONT-117')).toBe('realizeBy');
            expect(fixOf(broken, 'CR-ONT-118')).toBe('realizeBy');
        }, 480_000);

        it('R6: a connection between implementation items is an interface typed by an interface def', () => {
            const { broken, kept } = reports();
            // By name: the anonymous one has no qualified id, and is named by its ends.
            const names = (report: RuleReport) => (report.violations as (Finding & { elementName: string })[])
                .filter(v => v.ruleId === 'CR-ONT-119').map(v => v.elementName).sort();
            // The untyped logical connection is not Implementation's: a Logical connection may stay rough.
            expect(names(broken)).toEqual(['board → hand', 'hwLink']);
            expect(names(kept)).toEqual([]);
            expect(kept.ruleResults?.['CR-ONT-119']?.subjects).toBeGreaterThanOrEqual(1);
            expect(fixOf(broken, 'CR-ONT-119')).toBe('makePrecise');
        }, 480_000);

        it('R6 in one workspace: an edge is the workspace\'s when both its ends are', () => {
            // A projected edge is no element, so no workspace lists it; without this it is never judged there.
            const scoped = validateWithFixture('fixture_p14', fixture(false), [...flags, '--workspace', 'P14System']);
            const names = (scoped.violations as (Finding & { elementName: string })[])
                .filter(v => v.ruleId === 'CR-ONT-119').map(v => v.elementName).sort();
            expect(names).toEqual(['board → hand', 'hwLink']);
        }, 480_000);

        it('R7: a hazard reaches an element of the system\'s trees through trace links', () => {
            const { broken, kept } = reports();
            expect(flagged(broken, 'CR-ONT-120')).toEqual(['p14Hazard']);
            expect(flagged(kept, 'CR-ONT-120')).toEqual([]);
            expect(fixOf(broken, 'CR-ONT-120')).toBeUndefined();
        }, 480_000);

        it('R8: an interface states no direction of its own: its ports do', () => {
            const { broken, kept } = reports();
            for (const report of [broken, kept]) {
                expect(flagged(report, 'CR-MED-050')).toEqual([]);
                expect(report.ruleResults?.['CR-MED-050']).toBeUndefined();
            }
        }, 480_000);

        it('R9: a system is held only by a system of systems, a virtual system names systems by reference; a UI element never sits in the software tree', () => {
            const { broken, kept } = reports();
            expect(flagged(broken, 'CR-ONT-121')).toEqual(['strayCell', 'strayOwned']);
            expect(flagged(broken, 'CR-ONT-122')).toEqual(['strayScreen']);
            expect(flagged(broken, 'CR-ONT-123')).toEqual(['strayComponent', 'strayOwned']);
            for (const id of ['CR-ONT-121', 'CR-ONT-122', 'CR-ONT-123']) {
                expect(flagged(kept, id)).toEqual([]);
                expect(fixOf(broken, id)).toBe('placeUnder');
            }
            expect(kept.ruleResults?.['CR-ONT-121']?.subjects).toBeGreaterThanOrEqual(2);
        }, 480_000);

        it('R10: a software component builds into a deployment unit', () => {
            const { broken, kept } = reports();
            type Full = RuleReport & { modelFindings?: { code: string; message: string }[]; diagnostics?: { message: string }[] };
            for (const report of [broken, kept] as Full[]) {
                // Neither MEMO's end check nor the compiler's conformance check refuses `swA` as what builds in.
                expect((report.modelFindings ?? []).filter(f => f.code === 'relationship-end-kind' && f.message.includes('buildsInto'))).toEqual([]);
                expect((report.diagnostics ?? []).filter(d => d.message.includes('p14Software::swA'))).toEqual([]);
            }
        }, 480_000);

        it('CR-ONT-106: a system a system of systems uses as a constituent keeps its own package', () => {
            const { broken, kept } = reports();
            expect(flagged(broken, 'CR-ONT-106')).toEqual(['P106A', 'P106B']);
            expect(flagged(kept, 'CR-ONT-106')).toEqual([]);
        });

        it('CR-ONT-091: a step of a safety-critical function needs its own test, whichever way it is written', () => {
            const { broken, kept } = reports();
            expect(flagged(broken, 'CR-ONT-091')).toEqual(['step2', 'step3']);
            expect(fixOf(broken, 'CR-ONT-091')).toBe('createAndLink');
            expect(flagged(kept, 'CR-ONT-091')).toEqual([]);
        }, 480_000);
    });
}
