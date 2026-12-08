import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { social } from "@/lib/social";

export const metadata = {
  title: "Privacy Policy — TraceBug",
  description:
    "TraceBug privacy policy. Your bug reports never go to TraceBug. You choose what's sent to GitHub, Linear, Jira, Slack or your AI provider.",
  alternates: { canonical: "/privacy" },
  ...social("TraceBug privacy policy", "Your bug reports never go to TraceBug. You choose what is sent to GitHub, Linear, Jira, Slack or your AI provider.", { url: "https://tracebug.dev/privacy" }),
};

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-background text-text-primary">
      <Navbar />
      <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-28 pb-20">

        <h1 className="mb-2 text-h2 font-medium text-text-primary">Privacy Policy</h1>
        <p className="text-text-muted mb-10">
          Last updated: December 4, 2026
        </p>

        <div className="space-y-8 text-text-muted leading-relaxed">
          <section>
            <h2 className="text-xl font-semibold text-text-primary mb-3">
              Overview
            </h2>
            <p>
              TraceBug is a QA bug reporting tool that records user interactions
              during testing sessions and generates developer-ready bug reports.
              TraceBug is designed with privacy as a core principle:{" "}
              <strong className="text-text-primary">
                your bug reports never go to TraceBug
              </strong>
              . There is no TraceBug server that receives your reports. A
              capture&apos;s content stays on your device until you choose to
              send it somewhere, and the only destinations are services you
              configure yourself: GitHub, Linear, Jira, Slack, or an AI provider.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mb-3">
              Data Collection
            </h2>
            <p className="mb-3">
              TraceBug records nothing until you start a capture on a tab. While
              a capture you started is running, the following is recorded on
              your device:
            </p>
            <ul className="list-disc pl-6 space-y-1">
              <li>
                <strong className="text-text-primary">User interactions</strong>{" "}
                — clicks (element tag, text, id, class), form inputs, select
                changes, form submissions, and page navigation. When you click
                a button, the values in the fields of that same form or section
                are recorded too, so the report shows what the button acted on;
                password, email, phone, card and one-time-code fields are left
                out entirely
              </li>
              <li>
                <strong className="text-text-primary">Console errors</strong> —
                console.error() messages, unhandled exceptions, and promise
                rejections with stack traces
              </li>
              <li>
                <strong className="text-text-primary">Network requests</strong>{" "}
                — fetch and XMLHttpRequest URLs, methods, status codes, and
                response times
              </li>
              <li>
                <strong className="text-text-primary">Screenshots</strong> —
                captured only when you take one, and kept with the bug report
              </li>
              <li>
                <strong className="text-text-primary">Screen recording</strong>{" "}
                — only if you turn on &ldquo;Events + Video&rdquo;: a video of
                the tab, window or screen you choose to share, including that
                tab&apos;s audio
              </li>
              <li>
                <strong className="text-text-primary">Microphone audio</strong>{" "}
                — only if you turn the microphone on for a recording; your voice
                is recorded into that video and nowhere else
              </li>
              <li>
                <strong className="text-text-primary">Environment info</strong>{" "}
                — browser name/version, operating system, viewport size, device
                type, and connection type
              </li>
              <li>
                <strong className="text-text-primary">Voice transcripts</strong>{" "}
                — speech-to-text transcriptions when the user explicitly uses
                the Voice Note feature. The browser does the speech recognition
                (the Web Speech API): in Chrome your voice is sent to Google&apos;s
                speech service and in Edge to Microsoft&apos;s, under their
                privacy policies. TraceBug never receives the audio and keeps
                only the text
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mb-3">
              Data Storage
            </h2>
            <ul className="list-disc pl-6 space-y-1">
              <li>
                <strong className="text-text-primary">Browser extension (2.0 and later):</strong>{" "}
                the bug tickets you save, with their screen recordings, are
                stored in the extension&apos;s own storage (IndexedDB), which
                websites cannot read; a website can
                reach only the tickets saved on that same website, and only the
                extension&apos;s own pages (such as Home) list them all. Tickets
                saved by earlier versions are moved there the next time you open
                that website. While a capture is running, its events are kept in
                the{" "}
                <strong className="text-text-primary">localStorage</strong> of the
                website you are capturing, which that website&apos;s own scripts
                can read. Saved tickets stay until you delete them.
              </li>
              <li>
                <strong className="text-text-primary">Saved tests (extension 2.0 and later):</strong>{" "}
                a capture you save as a test (its steps and checks) and the results
                of each Replay run (the failed step, the errors seen and a
                screenshot; the newest 20 per test) are stored in the
                extension&apos;s own storage, which websites cannot read. Values
                TraceBug masked at capture, such as passwords, are never stored:
                Replay asks you for them before a run and forgets them when you
                close the Home tab, or, if you tick Remember, when you close
                the browser (they are kept in its session storage, not on disk). Nothing is sent anywhere unless you choose
                Send to AI or export the run to a file.
              </li>
              <li>
                <strong className="text-text-primary">npm SDK, and extension versions before 2.0:</strong>{" "}
                a capture&apos;s events and the tickets you save are stored in
                the localStorage of the website you captured. That storage
                belongs to the website, so the website&apos;s own scripts can
                read it.
              </li>
              <li>
                Screen recordings, your settings and the recording options are
                stored in the extension&apos;s own storage (
                <code className="text-accent">chrome.storage.local</code>), which
                websites cannot read. So are three counters (audits run, tickets
                saved, reports exported) that decide when the popup offers its
                optional email signup; they never leave your machine unless you
                tick the box to send them with your email. The extension also
                keeps a short summary of each Site Audit you run (the site and
                page address, scores and how many problems were found; no page
                content) so its Home page can list them, and which
                getting-started steps you have done. Neither ever leaves your
                device. Home&apos;s Back up writes your tickets (with their screen
                recordings, if you tick that box) and your saved tests to a file on
                your own computer; it never includes your tracker tokens, AI keys or
                settings, and TraceBug sends the file nowhere.
              </li>
              <li>
                Voice-note transcripts come from your browser&apos;s speech
                recognition, which in Chrome and Edge sends the audio to Google&apos;s
                or Microsoft&apos;s speech service while you speak. TraceBug keeps
                only the text, and never receives the audio. Don&apos;t use Voice
                Note if that isn&apos;t acceptable for what you would say.
              </li>
              <li>
                <strong className="text-text-primary">
                  No capture is sent anywhere unless you send it
                </strong>{" "}
                — and never to TraceBug. See &ldquo;What leaves your device, and
                when&rdquo; below.
              </li>
              <li>
                API tokens and keys you enter (GitHub, Linear, Jira, Slack, OpenAI,
                Anthropic, Ollama) are stored in{" "}
                <code className="text-accent">chrome.storage.local</code> on
                your own device, and are sent only to the service they belong
                to. They are never stored on the websites you test, and never
                reach TraceBug.
              </li>
              <li>
                After you file an issue, the extension remembers which
                repository or team and labels you used on that site, keyed by
                the site&apos;s origin only (for example{" "}
                <code className="text-accent">https://app.example.com</code>,
                never the page or path), in{" "}
                <code className="text-accent">chrome.storage.local</code>.
                Nothing is remembered from private windows; at most 200 sites
                are kept; Settings → Integrations → Preferences →
                &ldquo;Remembered choices&rdquo; → Forget deletes them.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mb-3">
              Sensitive Data Protection
            </h2>
            <p className="mb-3">
              TraceBug automatically redacts sensitive information before it is
              stored:
            </p>
            <ul className="list-disc pl-6 space-y-1">
              <li>Password fields — values replaced with <code className="text-accent">[REDACTED]</code></li>
              <li>Email and phone fields — what you type is replaced with <code className="text-accent">[REDACTED]</code>; a replayed test asks for the value when it runs</li>
              <li>Credit card numbers — detected and redacted</li>
              <li>Social Security Numbers — detected and redacted</li>
              <li>API tokens and authorization headers — detected and redacted</li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mb-3">
              Data Sharing
            </h2>
            <p>
              TraceBug does <strong className="text-text-primary">not</strong>:
            </p>
            <ul className="list-disc pl-6 space-y-1 mt-2">
              <li>Run a server that receives your reports — there isn&apos;t one</li>
              <li>Use analytics, telemetry, or tracking of any kind in the extension or the SDK</li>
              <li>Share, sell, or transfer your data to anyone of its own accord</li>
              <li>Use data for advertising, profiling, or creditworthiness</li>
              <li>Send anything you have not chosen to send</li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mb-3">
              What leaves your device, and when
            </h2>
            <p className="mb-3">
              Four things can leave your device, and each is started by you.
              Reports only ever go to the services you choose. TraceBug itself
              receives only the uninstall survey below and what you type into a
              form described under This Website.
            </p>
            <ul className="list-disc pl-6 space-y-2">
              <li>
                <strong className="text-text-primary">
                  A report you send to an issue tracker or an AI provider
                </strong>{" "}
                — when you click Send for GitHub, Linear, Jira, Slack, or ask for AI
                analysis, the report content is sent directly from your browser
                to that service, using the token you supplied. For Jira that is
                your own Jira site (the address you enter), and nowhere else. In the extension
                you see the full report and the destination in a confirmation
                window first, and nothing is sent until you approve it. Those
                services then handle that data under their own privacy policies.
              </li>
              <li>
                <strong className="text-text-primary">&ldquo;Write it for me&rdquo;</strong>{" "}
                — fills the ticket&apos;s title and steps with Chrome&apos;s on-device
                AI where your browser has it: the text stays on your computer.
                Without it, and only if you saved your own AI key, it goes to that
                AI provider like AI analysis does, after you confirm.
              </li>
              <li>
                <strong className="text-text-primary">Share link</strong>{" "}
                — when you click it in TraceBug Home and confirm, the report&apos;s
                .html replay is saved as a secret Gist in your own GitHub account,
                using your GitHub token. Anyone you give the link to can open it.
                You can delete it on GitHub at any time.
              </li>
              <li>
                <strong className="text-text-primary">Report a problem</strong>{" "}
                — opens a GitHub issue or an email in your own mail app, filled in
                with what you typed and, if you leave it ticked, TraceBug&apos;s
                diagnostics (its version, your browser, its permissions and recent
                TraceBug errors; no web addresses or page content). You see it
                first and send it yourself.
              </li>
              <li>
                <strong className="text-text-primary">
                  &ldquo;Open in Claude&rdquo; or &ldquo;Open in ChatGPT&rdquo;
                </strong>{" "}
                — opens that chat site with the report text already filled in.
                For a short report the text is placed in the page address, so it
                is kept in your browser history like any address you visit.
              </li>
              <li>
                <strong className="text-text-primary">
                  The uninstall survey
                </strong>{" "}
                — removing the extension opens a page that receives the version
                number you had installed, plus whatever you choose to type in
                the optional form. Nothing else, and answering is optional:
                Skip sends nothing at all.
              </li>
              <li>
                <strong className="text-text-primary">
                  Anything you export and share yourself
                </strong>{" "}
                — an exported <code className="text-accent">.html</code> report
                is a file on your machine. Where it goes afterwards is entirely
                up to you.
              </li>
            </ul>
            <p className="mt-3">
              <strong className="text-text-primary">Site Audit</strong> sends
              nothing to TraceBug or anyone else, but it does make requests to the
              site you audit, the way the page itself would: it reads that site&apos;s{" "}
              <code className="text-accent">/robots.txt</code> and{" "}
              <code className="text-accent">/sitemap.xml</code>, and the All checks
              and Auto Review scans load the page once more in a hidden, phone-width
              frame to check the mobile layout. That second load runs the page&apos;s
              own scripts again, so the site sees it as one more visit. The audit
              never clicks, types or submits anything.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mb-3">
              This Website
            </h2>
            <p>
              tracebug.dev sets no cookies and has no ads or cross-site
              tracking. It counts page views and stores something only when you
              send it:
            </p>
            <ul className="list-disc pl-6 space-y-1 mt-2">
              <li>
                <strong className="text-text-primary">Page views</strong> — counted
                with{" "}
                <a href="https://www.goatcounter.com/help/privacy" className="text-primary hover:underline">GoatCounter</a>,
                an open-source counter that uses no cookies and keeps no personal
                data. For each view it receives the page path, the address&apos;s
                query string (so it can read campaign tags such as{" "}
                <code className="text-accent">?ref=</code> or{" "}
                <code className="text-accent">utm_source</code>), the referring
                site, the page title, your browser, screen size, and your IP
                address, which GoatCounter uses for a rough location and does not
                store. It isn&apos;t loaded on the sign-in, email, shared-report,
                dashboard, feedback or uninstall pages. The extension, the SDK and
                exported reports never load it.
              </li>
              <li>
                <strong className="text-text-primary">Email list</strong> — your
                email address, which form you used, your browser&apos;s user
                agent and referring page, and when you confirmed or unsubscribed.
                Used only to send release updates and early-access invitations,
                at most one email a month. We first send one email asking you to
                confirm; until you click its link, nothing else is sent to that
                address. Every update has a one-click unsubscribe link, and
                unsubscribing stops all emails at once. If you sign up from the
                extension popup and tick &ldquo;Also send my usage counts&rdquo;,
                we also store three numbers: how many audits, saved tickets and
                exports you have made. Nothing else about your use is sent.
                Emails are delivered by{" "}
                <a href="https://resend.com/legal/privacy-policy" className="text-primary hover:underline">Resend</a>,
                which receives only the address and the email itself. To have
                your address deleted entirely, reply to any email from us.
              </li>
              <li>
                <strong className="text-text-primary">Site Audit account</strong> — when the
                extension version you use asks for a free account after 3 audits, signing in
                stores your email address, an account id, and when you signed up and last signed
                in (in our database host, Supabase). The 6-digit sign-in code is emailed through
                Resend. We never receive your audits, the pages you audit or their addresses —
                the extension only tells itself that you are signed in. A separate, unticked box
                adds you to the email list above; signing in alone does not. You can delete the
                account from the extension (the account icon in the popup → Delete account, or
                Home → Account), or by writing to us (see Contact). Deleting it
                also removes your address from the email list. In Firefox, the browser asks for
                your OK before your email address is first sent to us.
              </li>
              <li>
                <strong className="text-text-primary">Feedback and uninstall forms</strong>{" "}
                — what you type, plus the extension version on the uninstall form.
                The feedback form is stored by our host, Netlify.
              </li>
              <li>
                <strong className="text-text-primary">Hosting</strong> — like any
                website, our host{" "}
                <a href="https://www.netlify.com/privacy/" className="text-primary hover:underline">Netlify</a>{" "}
                keeps standard request logs (IP address, page, time) under its own
                policy. The Product Hunt badge on our pages is an image loaded from
                Product Hunt, which therefore sees your IP address too.
              </li>
              <li>
                <strong className="text-text-primary">If someone else types your address</strong>{" "}
                — you get one confirmation email or one sign-in code and nothing
                more unless you act on it. A sign-in code request can leave an
                unused account holding only your address; write to us and we
                delete it.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mb-3">
              User Control
            </h2>
            <ul className="list-disc pl-6 space-y-1">
              <li>TraceBug only records a tab after you start a capture on it, and stops when you click Stop</li>
              <li>Screen recording and the microphone are off unless you turn them on</li>
              <li>Saved tickets can be deleted one by one from the Saved Tickets list</li>
              <li>The extension can be disabled or uninstalled at any time</li>
              <li>
                Clearing a website&apos;s data removes the TraceBug tickets saved
                on it; uninstalling the extension removes its own storage
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mb-3">
              Chrome Extension Permissions
            </h2>
            <div className="space-y-3">
              <div>
                <strong className="text-text-primary">activeTab</strong> — To
                inject the recording UI and capture screenshots on the current
                tab
              </div>
              <div>
                <strong className="text-text-primary">storage</strong> — To
                keep your settings, integration tokens and screen recordings on
                your device
              </div>
              <div>
                <strong className="text-text-primary">scripting</strong> — To
                inject the TraceBug SDK into the page context for session
                recording
              </div>
              <div>
                <strong className="text-text-primary">unlimitedStorage</strong>{" "}
                — A report with a replay or a video can exceed the default
                storage limit. It is stored only on your device.
              </div>
              <div>
                <strong className="text-text-primary">alarms</strong> — To
                cancel an unanswered send-confirmation window after two minutes.
              </div>
              <div>
                <strong className="text-text-primary">offscreen</strong> — To
                keep an optional screen recording running while you move
                between pages.
              </div>
              <div>
                <strong className="text-text-primary">tabCapture</strong> — To
                record the tab you opened TraceBug on, when you start a screen
                recording in "Tab" mode, without a share-picker dialog. Nothing
                is recorded until you click Start, and the recording stays on
                your device. Chrome only.
              </div>
              <div>
                <strong className="text-text-primary">debugger</strong>{" "}
                — To replay a saved test. Chrome doesn&apos;t let extensions ask
                for it later, so it is part of the install. TraceBug uses it only
                when you press Replay on a saved test: Replay opens the test&apos;s start page in its own tab,
                controls only that tab to do the saved steps, and lets go when
                the run ends or you press Stop. Chrome shows its debugging bar
                on every tab while it runs (Chrome&apos;s own notice; TraceBug controls only the Replay tab), and it goes away when the run ends. Results stay on your device. Chrome and Edge only.
              </div>
              <div>
                <strong className="text-text-primary">
                  Optional host permissions
                </strong>{" "}
                — <strong className="text-text-primary">Not requested at
                install.</strong> TraceBug captures the tab you are on from your
                own click. It asks for access to one specific address only when
                you save a GitHub, Linear, Jira, Slack, OpenAI, Anthropic or Ollama
                integration (for Jira, your own Jira site&apos;s address), or
                when you press Record a test in Home, for the one site you
                typed. Older versions could also ask for access to all
                sites; if you granted that, you can remove it in TraceBug
                settings.
              </div>
            </div>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mb-3">
              Open Source
            </h2>
            <p>
              TraceBug is fully open source. You can review the complete source
              code at{" "}
              <a
                href="https://github.com/prashantsinghmangat/TraceBug-ai"
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:text-accent transition-colors underline"
              >
                github.com/prashantsinghmangat/TraceBug-ai
              </a>
              .
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-text-primary mb-3">
              Contact
            </h2>
            <p className="mb-3">
              To have your data deleted or to ask what we hold about you, email{" "}
              <a href="mailto:tracebugdev@gmail.com" className="text-primary hover:text-accent transition-colors underline">
                tracebugdev@gmail.com
              </a>
              . We answer within 30 days.
            </p>
            <p>
              For other privacy questions you can also open a public issue at{" "}
              <a
                href="https://github.com/prashantsinghmangat/TraceBug-ai/issues"
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:text-accent transition-colors underline"
              >
                github.com/prashantsinghmangat/TraceBug-ai/issues
              </a>
              .
            </p>
          </section>

          <section className="border-t border-border pt-6 mt-10">
            <p className="text-sm text-text-muted">
              This privacy policy applies to the TraceBug browser extension
              (Chrome and Firefox) and the TraceBug SDK (npm package:
              tracebug-sdk).
            </p>
          </section>
        </div>
      </div>
      <Footer />
    </main>
  );
}
