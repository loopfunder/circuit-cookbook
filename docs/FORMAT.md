# Circuit recipe format

A contribution adds one UTF-8 JSON file at the path on its work item, from
`circuits/e001.json` to `circuits/e241.json`. Choose an open recipe slot from
`desk/items/`. The first three slots already contain example recipes. The
file describes an ideal passive network driven by a fixed 1 V source.

## Complete example

This historical example shows the complete file format for E004. Its two resistors meet the original electrical target. Current starter slots need a more developed network. See the [quality guide and passing studies](QUALITY.md).

```json
{
  "id": "e004",
  "title": "One eleventh reference",
  "purpose": "Drop the input voltage for a high-impedance measurement.",
  "output": 2,
  "parts": [
    { "type": "V", "a": 1, "b": 0 },
    { "type": "R", "a": 1, "b": 2, "value": 10000 },
    { "type": "R", "a": 2, "b": 0, "value": 1000 }
  ]
}
```

The gain is exactly 1/11, about 90,909 parts per million. A reading of
1,000,000 ppm means 1 V out per 1 V in.

## File and fields

Use at most 4,096 bytes, with no byte order mark or raw NUL. The file must be
one JSON object with exactly the fields below. Duplicate keys, including
escaped spellings of the same key, and the keys `__proto__`, `constructor`
and `prototype` are rejected. At most three containers may be nested.
Write numbers as unsigned decimal integers, with no leading zero
except for `0`, no fraction or exponent, and within the safe integer range.

| Field | Meaning and limits |
| --- | --- |
| `id` | The slot id, matching the filename without `.json`. |
| `title` | 1 to 60 characters naming the circuit. |
| `purpose` | 1 to 200 characters explaining how the circuit is used. |
| `output` | A node from 2 through 6 that occurs in the parts list. |
| `parts` | 3 to 8 entries including the source, subject to the item's lower cap if any. Order is arbitrary. |

Start plain text with an ASCII letter or digit. After that use ASCII letters,
digits, spaces, or the punctuation `.,'()&+%?;-`. No trailing spaces, line
breaks, links or domain-shaped text such as `example.com`. Use words for
units and explanations in prose.

| Part | Exact fields | Values and terminals |
| --- | --- | --- |
| Voltage source | `type: "V"`, `a`, `b` | Exactly one, with `a: 1` (positive input) and `b: 0` (ground). The model fixes it at 1 V. |
| Resistor | `type: "R"`, `a`, `b`, `value` | Whole ohms, 10 Ω to 1,000,000 Ω. |
| Capacitor | `type: "C"`, `a`, `b`, `value` | Whole nanofarads, 1 nF to 100,000 nF. |
| Inductor | `type: "L"`, `a`, `b`, `value` | Whole microhenries, 1 µH to 1,000,000 µH. |

The global series consists of `10, 12, 15, 18, 22, 27, 33, 39, 47, 56, 68, 82`
times nonnegative powers of ten within the listed range. Capacitors and
inductors can also use `1` in their stated units. An individual slot allows
a subset. Node numbers must be used consecutively from 0 through the largest
node. Each passive part connects two **different** nodes. Use the same
number wherever two wires join. There is no wire part or zero-value part.

### Connections and usefulness

Every internal node needs a path of **resistors** to node 0 or node 1. This
gives each node a resistive reference and guarantees a unique solution at
all positive angular frequencies, including ideal LC resonance frequencies.
A separate island or a node connected to both rails only through reactive
parts fails this rule.

Every passive part must affect the complex input-to-output transfer when
its own value changes with everything else held fixed. The check evaluates
this at DC for a divider and proves that there is some positive frequency
where the part matters for a filter. A dangling branch, a part across the
fixed voltage source, a balanced bridge arm with equal voltage at both
ends, or an electrically isolated branch can fail even if the measured
output meets both thresholds. Parallel parts are valid if each affects the
transfer. A load at the output, if needed, is part of your recipe.

### The base item contract

All limits are read from the base branch's item file. You cannot submit an
item file or state your own measured results.

| `spec` field | Meaning |
| --- | --- |
| `max_parts` | 3 to 8, including the voltage source. |
| `allowed.R`, `allowed.C`, `allowed.L` | Exact allowed values in the units above. An empty list disallows that part type. |
| `target.kind` | `divider`, `low-pass` or `high-pass`. |
| Divider `min_ppm`, `max_ppm` | Inclusive DC gain interval from 1 to 999,999 ppm for a resistor-only network. |
| Filter `pass_omega`, `stop_omega` | Required measurement points between 1 and 1,000,000,000 whole **radians per second**. For low-pass the pass point is lower than the stop point. For high-pass it is higher. Divide angular frequency by 2π to convert it to hertz. |
| Filter `pass_min_ppm`, `stop_max_ppm` | Inclusive minimum magnitude at the pass point and maximum magnitude at the stop point. The pass minimum is 1 to 1,000,000 ppm. The stop maximum is nonnegative and strictly lower. At least one reactive type must be allowed. These are two point measurements. |

Voltages follow nodal current balance with ground at zero and input at one.
With `s = jω` the admittances are `1/R`, `s C` and `1/(s L)` in SI units.
The check uses exact complex rational arithmetic and compares squared
magnitudes against squared thresholds. It rounds gain down to whole ppm
only when reporting the result. The AC site chart samples intermediate
points. A notch can meet a low-pass item and recover at higher frequencies.
The item label describes the two-point target. These are ideal-model results for an unloaded measurement probe.

The solver checks part usefulness with forward and reciprocal nodal solves.
A part matters when both branch voltage differences are nonzero at the same
frequency. With `n` internal nodes, the product of their numerators after
clearing the frequency denominators is a polynomial of degree at most
`4n`. Evaluating `4n + 1` distinct frequencies is enough to distinguish
an identically zero product. There are at most five internal nodes and thus
at most 21 probes. The arithmetic permits at most 120,000 rational reductions, 1,000,000 greatest-common-divisor steps and 4,096 bits per intermediate numerator or denominator.
A budget failure reports `too large to verify` and rejects the circuit.

Read the [quality guide](QUALITY.md) alongside the item’s `spec.quality` for branch, node, part-value, junction and distance limits.

### Copies

The check compares against every circuit already in the base checkout. A
copy is the same labelled multigraph after any renumbering of internal
nodes that still matches the designated output to output. Node 0 (ground)
and node 1 (positive input) stay fixed. Swapping a passive part's endpoints,
changing JSON or part order, whitespace, the id, title or purpose has no
effect. Part type, exact value and the number of parallel branches are part
of the identity. Different circuit graphs can have identical transfer
curves.

## Check and contribute

```sh
node tools/desk-check/local.mjs circuits/e005.json
```

Use Node 22 or newer. The last line starts with `ACCEPTED:` for a pass,
with part count, node count and measured gains. For a failure, correct the
reason on the `REJECTED:` line. The local check uses the items and merged
circuits in your checkout, so refresh it from the base branch before
submitting. Open a pull request with only your new file and the slot id as
its title. See [CONTRIBUTING.md](../CONTRIBUTING.md) for the Lease line.

**Your name beside a circuit schematic**

Circuit Cookbook shows your public handle beside the accepted circuit’s wiring diagram and simulated response. The credit stays with that circuit and appears on your contributor page.

## Designing a useful recipe

For warm-ups, start with a resistor from input to output and one from
output to ground. The gain is the lower resistor divided by the sum. For
one-pole filters, put a resistor between input and output and a capacitor
from output to ground to pass low frequencies. Switch their positions to
pass high frequencies. The transition is near `1/(R C)` rad/s, using ohms
and farads. For the steep slots, try two series resistors, with a capacitor
to ground from both the midpoint and output. Account for loading between
stages. Explain what the recipe does and the load it assumes.

## Reference corner for new filter commissions

The published band is a measured frequency range in radians per second. Its 0.707107 V/V threshold is the familiar −3 dB amplitude relative to the 1 V input. The reference sweep uses integer frequencies rounded from 10^(i/24) for i = 0 through 216, dropping duplicates. The endpoints at 1 and 1,000,000,000 rad/s must bracket the threshold in the named direction. Bisect the ordered grid indices, taking the lower middle index. Replace the lower endpoint if the sample is on the same side as the starting frequency, otherwise replace the upper endpoint. Treat equality as above the threshold. Stop at adjacent samples. This convention gives each response one reference interval, including when there is more than one crossing. Ordinary design tolerance is the full advertised interval, about 10% in frequency. The original passband, stopband, part and wiring requirements also apply.
