# Music video consults

The /book/ page requires a callback number and a privately stored finished song
before the server confirms a 10-minute Calendly appointment. There are no fees
or payments in this booking flow. It is off unless explicitly enabled.

## Netlify Functions environment
- RMI_CALENDLY_TOKEN: owner-created Calendly server token with availability:read
  and scheduled_events:write, entered as a secret in Netlify only.
- RMI_CALENDLY_EVENT_TYPE: Calendly API URI for the dedicated private/unlisted event.
- RMI_CONSULT_ORIGIN: optional canonical website origin, defaults to
  https://richmadeit.netlify.app (no trailing slash).
- RMI_CONSULT_ENABLED: default off. Set true only for a reviewed preview/test,
  then enable production after verification. Avoid sharing the raw Calendly
  event page, which does not have the required upload.

The host can retrieve the private file in Netlify's richmadeit-video-consults
blob store. In the Calendly record, utm_content is the intake UUID, which matches
the audio/<UUID>/song.<ext> object. Do not expose this store, token, or files in
the public repo. Establish a cleanup policy for old abandoned requests and
private client files before leaving the service enabled indefinitely.

Run node --test tests/video-consult.test.mjs. Run the existing Netlify build as
a regression check. On the actual deployment, verify the public no-file
submission cannot book, then test one approved non-customer booking and file
retrieval using a synthetic audio file, and cancel the booking afterwards.
