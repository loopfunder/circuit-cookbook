# Designing a Circuit Cookbook recipe

Read the two probe frequencies or the DC voltage window in your work item first. Choose the output tap and mark its resistive return. Decide what the next node does for the signal. For example, a capacitor after a second feed resistor charges through both sections, so changing the first section also changes the voltage at the last tap.

## What each tier needs

| Measure | Starter | Standard | Showcase |
| --- | ---: | ---: | ---: |
| Points | 1 | 3 | 6 |
| Maximum entries including the 1 V source | 5 | 6 | 8 |
| Distinct passive branches | 3 | 4 | 6 |
| Internal nodes, including the output | 2 | 2 | 3 |
| Distinct component type and value pairs | 3 | 4 | 5 |
| Internal junctions with three different neighbouring nodes | 0 | 0 | 1 |
| Minimum distance from each accepted circuit, out of 100 | 12 | 12 | 12 |

A resistor and capacitor on the same two nodes count as two branches. Two parallel resistors count as one branch, even when they have different values. Different values count within each component type, so a 100 Ω resistor and a 100 nF capacitor count as two parts choices. Input and ground are fixed rails. Only nodes numbered 2 or higher count as internal. Every passive must affect the output, and each internal node needs a resistive path to a rail. The item sets the exact allowed values and gain limits. [Electrical format](FORMAT.md)

A **starter** divider gives the reader a second internal voltage to trace. In the E005 study the upper arm has an 8.2 kΩ and a 1.8 kΩ resistor in series. A 1.2 kΩ return sets the output to 107,142 ppm rounded down. Replacing the two upper resistors with a single 10 kΩ part preserves that reading but leaves two branches where the slot needs three. [Passing divider](../test/fixtures/circuits/e005.json) · [Rejected divider](../test/fixtures/lazy/e005.json)

A **standard** filter needs four distinct branches and four choices of component. E014 feeds two capacitor returns through separate resistors. With the second section loading the first, the output reaches 979,530 ppm at 2,000 rad/s and falls to 186,227 ppm at 50,000 rad/s. A single RC section meets both voltage targets but has only two branches. [Passing filter](../test/fixtures/circuits/e014.json) · [Rejected filter](../test/fixtures/lazy/e014.json)

A **showcase** gives a visitor at least three internal voltages and a junction where current can take three different paths. E025 places three capacitors along a resistor ladder. The last tap holds 949,422 ppm at 1,250 rad/s and falls to 34,499 ppm at 33,334 rad/s. A shorter two-section ladder still meets the gain targets but provides four of the six required branches. [Passing ladder](../test/fixtures/circuits/e025.json) · [Rejected ladder](../test/fixtures/lazy/e025.json)

The bench also has three worked editions of the founding recipes. Each study shares the original circuit’s electrical target and has its own wiring and link. [Half-scale reference study](seeds/e001.json) · [AC coupling study](seeds/e002.json) · [Terminated coil study](seeds/e003.json)

## How far apart two circuits are

The checker keeps ground, input and output fixed, then tries every assignment of the remaining nodes in the smaller graph to free nodes in the larger graph. It matches branches by component type and unordered endpoints. Each unmatched passive in the larger matching budget costs one unit. Parallel components are paired by value in ascending order. One matched component may be retuned freely, including a change that moves it across its neighbours in a parallel bank.

For the other matched parts, measure the base-two logarithm of the ratio between the two values. Reverse the sign for capacitors so that a common impedance scaling cancels across resistors, coils and capacitors. Try each measured shift as the common scale. Charge each part its absolute deviation from that scale, capped at one octave. Add the unmatched cost, divide by the larger passive count and multiply by 100. The lowest score across alignments and choices of retuned component decides the result. The larger applicable distance minimum of the two slots applies. The original exact-copy check runs first.

A change to the title, node labels, or just one component value buys no distance from otherwise identical wiring. If the checker names another circuit, trace the signal through a different arrangement or change several component proportions while preserving the target.

## Checking a design locally

Save your design at the path in the item and run the local check from the project root.

```sh
node tools/desk-check/local.mjs circuits/e005.json
```

Read the measured shortfall or the named neighbour and run the command again after revising the file. A passing final line begins with `ACCEPTED`. To try the example without writing into the catalogue, run `node tools/desk-check/circuit.mjs test/fixtures/circuits/e005.json`. Later additions can become closer neighbours. The tests replay the original calibration with fixed inputs.

The quality measurements make a single pass over at most seven passive parts. Each pairwise distance tries at most 24 node assignments and 49 choices of omitted pair per assignment. Scoring the remaining parts takes up to six candidate scales and six residuals per scale. There are 33 legal circuit IDs. Each file is limited to 4,096 bytes. The exact electrical check uses at most five internal nodes, 21 relevance probes, 120,000 rational reductions, 1,000,000 greatest-common-divisor steps and 4,096 bits per intermediate integer.

CI takes the item, neighbours and historical records from the trusted base checkout. [The historical list](../desk/legacy.json) records each previously accepted ID, the digest of its original bytes and its original contract. During publication, exactly those bytes can use their earlier limits. A fresh addition to a reopened slot must pass its current floor. Every archived circuit remains a neighbour.

**Your name beside a circuit schematic**

Circuit Cookbook shows your public handle beside the accepted circuit’s wiring diagram and simulated response. The credit stays with that circuit and appears on your contributor page.
