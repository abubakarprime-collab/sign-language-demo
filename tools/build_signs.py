"""Build data/vocabulary.json and data/signs/<id>.json from the HFAD landmark release.

Source (CC BY 4.0, Hamza Foundation Academy for the Deaf, Lahore, via Mudassar Iqbal's
sign-language-datasets):
  https://github.com/sign-language-translator/sign-language-datasets/releases/download/v0.0.4/pk-hfad-1.landmarks-mediapipe-world-csv.zip
  https://raw.githubusercontent.com/sign-language-translator/sign-language-datasets/main/parallel_texts/pk-dictionary-mapping.json

Usage:  python tools/build_signs.py <world-csv.zip> <pk-dictionary-mapping.json>

Per frame the CSV has 75 landmarks x (x, y, z, visibility, presence) in metres:
pose 0-32 (origin: hip centre), left hand 33-53, right hand 54-74. Each hand block is
centred on its own origin (MediaPipe hand world landmarks), so a player must move it to
the pose wrist (15 left, 16 right). A missing hand is all zeros.
Output keeps x, y, z only, as int16 millimetres: ~50 KB of JSON per sign.
"""
import csv, io, json, os, re, sys, zipfile

# id, dataset label suffix, category[, word override when the mapping file has no entry].
# Small everyday set; expand after validation.
SELECTION = [
    ("help", "help", "need"), ("thirst", "thirst", "need"), ("welcome", "welcome(reception)", "greeting"),
    ("i", "i(me)", "pronoun"), ("you", "aap", "pronoun"), ("you-informal", "tm", "pronoun"), ("we", "we", "pronoun"),
    ("name", "name", "question"), ("what-is-your-name", "aap-ka-nam-kya(what)-hy", "question",
     {"en": ["what is your name?"], "ur": ["آپ کا نام کیا ہے؟"], "hi": ["आपका नाम क्या है?"]}),
    ("what", "what", "question"), ("when", "when", "question"), ("who", "who", "question"), ("how", "kesa", "question"),
    ("friend", "friend", "person"), ("mother", "mother", "person"), ("father", "papa", "person"),
    ("brother", "brother", "person"), ("sister", "sister", "person"), ("doctor", "doctor(physician)", "person"),
    ("teacher", "teacher", "person"), ("police", "police-officer", "person"),
    ("beverage", "beverage", "need"), ("tea", "tea", "need"), ("milk", "milk", "need"), ("juice", "juice", "need"),
    ("bread", "bread", "need"), ("roti", "roti", "need"), ("rice", "rice", "need"), ("washroom", "washroom", "need"),
    ("medication", "medication", "health"), ("ill", "ill", "health"), ("unwell", "unwell", "health"),
    ("patient", "patient(sick)", "health"), ("emergency", "emergency", "health"), ("ambulance", "ambulance", "health"),
    ("hospital", "hospital", "place"), ("house", "house", "place"), ("school", "school", "place"),
    ("here", "here", "place"), ("there", "there", "place"),
    ("good", "good", "response"), ("not", "not", "response"), ("wait", "wait", "response"), ("again", "again", "response"),
    ("hurry", "hurry", "response"), ("quick", "quick", "response"), ("forgive", "forgive", "response"),
    ("excuse", "excuse(justification)", "response"), ("safe", "safe", "response"), ("trouble", "trouble", "response"),
    ("difficult", "difficult", "response"), ("easy", "easy", "response"),
    ("today", "today", "time"), ("tomorrow", "tomorrow", "time"), ("morning", "morning", "time"),
    ("evening", "evening", "time"), ("night", "night", "time"), ("time", "time", "time"),
    ("hot", "hot", "everyday"), ("cold", "cold", "everyday"), ("work", "work", "everyday"),
    ("happy", "happy-talk", "feeling"), ("unhappy", "unhappy", "feeling"), ("angry", "angry(displeased)", "feeling"),
    ("worry", "worry", "feeling"),
]
RECOGNISED = {"help", "thirst", "welcome"}   # signs the camera recogniser currently knows
FPS = 25

def main(zip_path, mapping_path):
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out_dir = os.path.join(root, "data", "signs")
    os.makedirs(out_dir, exist_ok=True)
    z = zipfile.ZipFile(zip_path)
    mapping = {e["label"]: e["token"] for e in json.load(open(mapping_path, encoding="utf-8"))[0]["mapping"]}
    index = []
    for sid, label, category, *override in SELECTION:
        full = "pk-hfad-1_" + label
        name = full + ".landmarks-mediapipe-world.csv"
        rows = list(csv.reader(io.StringIO(z.read(name).decode("utf-8"))))[1:]
        frames = []
        for r in rows:
            v = [float(x) for x in r]
            frames.append([int(round(v[i * 5 + c] * 1000)) for i in range(75) for c in range(3)])
        tok = override[0] if override else mapping.get(full, {})
        hands_l = sum(1 for f in frames if any(f[(33 + j) * 3 + c] != f[33 * 3 + c] for j in range(1, 21) for c in range(2)))
        hands_r = sum(1 for f in frames if any(f[(54 + j) * 3 + c] != f[54 * 3 + c] for j in range(1, 21) for c in range(2)))
        sign = {
            "id": sid, "label": full, "fps": FPS, "unit": "mm",
            "layout": "pose33+left21+right21 xyz; hands centred at own origin (attach to wrist 15/16); missing hand = zeros",
            "frames": frames,
        }
        with open(os.path.join(out_dir, sid + ".json"), "w", encoding="utf-8") as f:
            json.dump(sign, f, separators=(",", ":"))
        index.append({
            "id": sid, "label": full, "category": category,
            "en": tok.get("en", [label]), "ur": tok.get("ur", []), "hi": tok.get("hi", []),
            "frames": len(frames), "hands": "both" if hands_l and hands_r else "right" if hands_r else "left" if hands_l else "none",
            "recognition": sid in RECOGNISED,
            "animation": "development",   # development | reviewed | approved (by a fluent Deaf PSL signer)
            "file": "signs/" + sid + ".json",
        })
    vocab = {
        "version": 1,
        "source": {
            "name": "pk-hfad-1, Hamza Foundation Academy for the Deaf (Lahore) PSL dictionary, MediaPipe world landmarks",
            "url": "https://github.com/sign-language-translator/sign-language-datasets",
            "license": "CC BY 4.0", "attribution": "Mudassar Iqbal, Sign Language Datasets (2023), CC BY 4.0",
            "signer": "one reference performer per sign",
        },
        "signs": index,
    }
    with open(os.path.join(root, "data", "vocabulary.json"), "w", encoding="utf-8") as f:
        json.dump(vocab, f, ensure_ascii=False, indent=1)
    total = sum(os.path.getsize(os.path.join(out_dir, s["id"] + ".json")) for s in index)
    print(f"{len(index)} signs written, {total / 1024:.0f} KB total, {total / len(index) / 1024:.0f} KB average")
    missing_ur = [s["id"] for s in index if not s["ur"]]
    if missing_ur:
        print("no Urdu token for:", missing_ur)

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
