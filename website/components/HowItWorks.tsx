import SectionHeading from "@/components/SectionHeading";
import Shortcut from "@/components/Keycap";

// The product in four steps, set as a ruled row rather than cards. Same four
// steps, same words, as the Chrome listing and the README opening.
const STEPS = [
  {
    label: "Capture the bug",
    desc: (
      <>
        Press <Shortcut /> and reproduce it. Replay, console errors, failed requests and the
        exact steps land in one report.
      </>
    ),
  },
  {
    label: "Give it to your agent",
    desc: "Claude Code, Cursor or any MCP client reads the evidence on your machine and fixes the code. Or send the file to a person.",
  },
  {
    label: "Save it as a test",
    desc: "TraceBug suggests what to check: the message showing, the page the flow ends on. You tick what matters.",
  },
  {
    label: "Replay after the fix",
    desc: "Verified when your checks pass and the recorded error is gone; Still failing shows the step. In Firefox, export a Playwright test.",
  },
];

export default function HowItWorks() {
  return (
    <section id="how" className="py-section">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          align="left"
          eyebrow="How it works"
          title="From bug to a checked fix"
          subtitle="Building with Claude Code, Cursor or an AI app builder? Your agent can write the code, but it can’t see the browser. Capture the bug once, hand it over, and replay it after the fix."
          className="mb-12"
        />

        <ol className="grid gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map(({ label, desc }, i) => (
            <li key={label} className="bg-background p-6 lg:p-8">
              <span className="font-mono text-[13px] text-text-subtle">0{i + 1}</span>
              <h3 className="mt-6 text-[18px] font-medium text-text-primary">{label}</h3>
              <p className="mt-2 text-[15px] leading-[1.6] text-text-muted">{desc}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
