import { Link } from "wouter";
import { PublicFooter, PublicHeader } from "@/components/PublicChrome";

function LegalShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="public-site min-h-screen">
      <PublicHeader />
      <main className="public-centered-page">
        <article className="mx-auto max-w-3xl space-y-8">
          {children}
          <div className="border-t border-border pt-5 text-sm text-muted-foreground">
            <Link href="/legacy-voice" className="underline">Legacy Voice setup</Link>
            <span className="mx-2">·</span>
            <Link href="/terms" className="underline">Terms</Link>
            <span className="mx-2">·</span>
            <Link href="/privacy" className="underline">Privacy</Link>
          </div>
        </article>
      </main>
      <PublicFooter />
    </div>
  );
}

export function LegacyVoiceTermsPage() {
  return (
    <LegalShell>
      <header className="space-y-3">
        <p className="public-kicker">Terms of Service addendum</p>
        <h1 className="public-display text-4xl sm:text-5xl">Legacy Voice</h1>
        <p className="text-sm text-muted-foreground">Effective November 14, 2026</p>
      </header>
      <section className="space-y-3 text-sm leading-7">
        <h2 className="font-serif text-2xl">What Legacy Voice does</h2>
        <p>
          Legacy Voice is an optional, separate paid feature. A living account owner may consent to a voice model based on their own recordings. After a named contact submits proof of death and an administrator approves the request, the account can become a memorial account. Approval locks the speaker’s voice settings and training data from further changes.
        </p>
        <p>
          The speaker plan is $24.99 per month. Each legacy contact pays separately to use a memorial conversation, at $24.99 per month plus metered generated-audio usage. The usage rate is set by an administrator and shown before access begins. Existing Premium prices and benefits are separate.
        </p>
      </section>
      <section className="space-y-3 text-sm leading-7">
        <h2 className="font-serif text-2xl">Consent and eligibility</h2>
        <p>
          Only the owner of an account may set up that account’s Legacy Voice. You may not create a voice model for another person or use Space guest recordings. The owner must record and submit the consent statement, pass the provider’s live voice challenge, select recordings, and approve the exact transcripts included in the voice scope.
        </p>
        <p>
          Legacy Voice currently uses a professional voice-cloning provider. The provider processes the selected audio and verification recording under its own terms and privacy practices. The app shows a recommended audio target; the provider may require additional eligible audio or may reject samples.
        </p>
      </section>
      <section className="space-y-3 text-sm leading-7">
        <h2 className="font-serif text-2xl">Activation and replies</h2>
        <p>
          A contact invitation does not grant access. A named contact must claim the invitation using the invited email, submit an obituary or death certificate, and describe their relationship. Nothing activates until an administrator reviews and approves the request. We may decline incomplete or unverifiable requests.
        </p>
        <p>
          Answers are assembled only from verbatim excerpts in transcripts the speaker approved and selected. Each spoken answer links to its original recording. If no relevant excerpt is found, the response is text only and says that no matching recording was found. Legacy Voice does not generate new opinions, memories, or arbitrary read-aloud content.
        </p>
        <p>
          Legacy Voice is not a substitute for a person, professional advice, emergency services, or a legal determination. Do not rely on it for medical, legal, financial, or safety-critical decisions.
        </p>
      </section>
      <section className="space-y-3 text-sm leading-7">
        <h2 className="font-serif text-2xl">Use restrictions and limits</h2>
        <p>
          The app provides no “say this” mode, downloadable or exportable generated audio, phone calls, or public sharing of generated audio. Generated playback is served only to the signed-in contact inside the private conversation and is not saved as a downloadable app file. We cannot prevent a person from recording playback using another device or system-level tools.
        </p>
        <p>
          Conversations are private to each named contact’s signed-in account and are rate-limited. You may not share access credentials, bypass those limits, or use Legacy Voice to impersonate or deceive others.
        </p>
      </section>
      <section className="space-y-3 text-sm leading-7">
        <h2 className="font-serif text-2xl">Pausing, deletion, and billing</h2>
        <p>
          While alive, the speaker may pause, edit the selected scope, or request permanent deletion of the voice model and training scope. Original recordings are not removed by Legacy Voice deletion. The spoken consent receipt remains as a permanent record. Once the account is memorialized, voice training and scope changes are locked.
        </p>
        <p>
          Subscriptions and metered usage are billed through Stripe. Usage is measured from the duration of generated audio. Estimated charges may differ from the final invoice because of provider processing, rounding, billing timing, or taxes. A contact must have an active subscription and a configured rate before the app will generate audio.
        </p>
      </section>
    </LegalShell>
  );
}

export function LegacyVoicePrivacyPage() {
  return (
    <LegalShell>
      <header className="space-y-3">
        <p className="public-kicker">Privacy Policy addendum</p>
        <h1 className="public-display text-4xl sm:text-5xl">Voice and memorial data</h1>
        <p className="text-sm text-muted-foreground">Effective November 14, 2026</p>
      </header>
      <section className="space-y-3 text-sm leading-7">
        <h2 className="font-serif text-2xl">Sensitive voice information</h2>
        <p>
          A voice recording and a model that can identify or reproduce a person’s voice may be biometric or otherwise sensitive personal information under applicable law. We process Legacy Voice data only after the account owner opts in and records consent. We do not use Space guest recordings to create a Legacy Voice.
        </p>
        <p>
          Legacy Voice data includes the consent statement and audio receipt, selected recording audio, speaker-approved transcript snapshots, provider verification and training state, contact emails, activation proof, private conversation text, source references, subscription information, and generated-audio usage records.
        </p>
      </section>
      <section className="space-y-3 text-sm leading-7">
        <h2 className="font-serif text-2xl">Storage and service providers</h2>
        <p>
          Uploaded consent audio and activation evidence are stored in private application storage and are not exposed through public URLs. Activation proof is available only to administrators reviewing the request and is removed after a decision when storage permits. Access to original source clips is restricted to the speaker and the approved, subscribed contact who is entitled to that conversation.
        </p>
        <p>
          Selected voice samples and the live verification recording are sent to the professional voice provider so it can verify and train the model. Voice responses are generated by that provider from the exact approved transcript excerpts and are held temporarily in the signed-in app session; the app does not persist generated audio as a downloadable file. The provider’s own storage, retention, and security practices may also apply to data sent to it.
        </p>
        <p>
          Stripe processes subscription payments and usage events. We send the contact’s Stripe customer reference, generated-audio duration, event identifier, and billing timestamps to record metered usage. We do not send the conversation question or transcript excerpt as part of the Stripe usage event.
        </p>
      </section>
      <section className="space-y-3 text-sm leading-7">
        <h2 className="font-serif text-2xl">Access and purpose limits</h2>
        <p>
          Only the account owner may set up their voice. A named contact must claim an invitation using the matching email. A contact’s activation request requires proof of death and administrator approval. Admin review actions and access to proof files are recorded in an audit log.
        </p>
        <p>
          Retrieval uses only the speaker-approved transcript snapshots for the recordings they selected. Replies are verbatim excerpts with links to the source recordings; when no excerpt matches, the app returns text only. Conversation history is stored separately for each contact and is not shown to other contacts.
        </p>
      </section>
      <section className="space-y-3 text-sm leading-7">
        <h2 className="font-serif text-2xl">Control and retention</h2>
        <p>
          While alive, the speaker can pause the feature, change the selected recording scope, and request deletion of the provider voice and training scope. The original recordings remain in the account. The consent recording, consent text, and consent date are retained as a permanent consent receipt; deletion of the model does not erase that receipt.
        </p>
        <p>
          After an account becomes a memorial account, its voice and approved scope are locked. Private conversations, billing usage, activation decisions, and the consent receipt are retained as needed to provide the service, honor the speaker’s recorded choice, prevent misuse, and meet legal or accounting obligations. Contact access and generated audio are not public.
        </p>
      </section>
    </LegalShell>
  );
}
