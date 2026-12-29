# Speech test clips

Four short recordings with reference transcripts for `node tests/speech-bench.mjs`
and the headless end-to-end test. They are not team recordings.

Source: Google FLEURS (https://huggingface.co/datasets/google/fleurs), CC BY 4.0.
`ur_pk-*.wav` are from the Urdu test split (rows 1 and 5), `en_us-*.wav` from the
English validation split (rows 3 and 5). 16 kHz mono float WAV, unchanged.
`refs.json` holds the file name, language and the dataset's own transcript.

Caveat: FLEURS is listed among the Shruti model's training sets (see
`vendor/shruti/ur-int8/NOTICE`), so these clips measure speed and basic function,
not real-world accuracy. Accuracy for this project is measured with the team's
own recordings (Phase 6 benchmark, kept out of git).
