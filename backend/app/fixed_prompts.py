"""Fixed lines the web app plays from pre-recorded WAVs (scripts/bake_prompts.py). 20 keys × 3 languages.

The `progress_*` lines narrate the extension's task stages (its `task.progress` messages are English only), so a
Telugu or Hindi user hears what is happening on Amazon in their own language, instantly and without a TTS call.

The Hindi lines avoid gendered first-person verbs so they suit either TTS voice.
Brand names are written in each script ("अमेज़न", "అమెజాన్") because the Indic TTS models read only their own script.
TODO: have a native speaker proof-read the Telugu and Hindi.
"""

FIXED_PROMPTS: dict[str, dict[str, str]] = {
    "greeting": {
        "te": "నమస్కారం, నేను సారథి. మీ షాపింగ్‌లో సహాయం చేస్తాను. మీరు ఏమి కొనాలనుకుంటున్నారో చెప్పండి.",
        "hi": "नमस्ते, मैं सारथी हूँ, खरीदारी में आपकी मदद के लिए। बताइए, आप क्या खरीदना चाहते हैं?",
        "en": "Hello, I am Saarathi, your shopping assistant. Tell me what you would like to buy.",
    },
    "didnt_catch": {
        "te": "క్షమించండి, నాకు అర్థం కాలేదు. దయచేసి మళ్ళీ చెప్పండి.",
        "hi": "माफ़ कीजिए, बात समझ नहीं आई। कृपया फिर से बोलिए।",
        "en": "Sorry, I didn't catch that. Please say it again.",
    },
    "lang_confirm": {
        "te": "సరే, ఇకపై నేను తెలుగులో మాట్లాడతాను.",
        "hi": "ठीक है, अब से बात हिंदी में होगी।",
        "en": "Okay, I will speak in English from now on.",
    },
    "confirm_cart": {
        "te": "దీన్ని మీ కార్ట్‌లో చేర్చమంటారా? దయచేసి అవును లేదా వద్దు అని చెప్పండి.",
        "hi": "क्या इसे आपके कार्ट में जोड़ दें? कृपया हाँ या ना कहिए।",
        "en": "Should I add this to your cart? Please say yes or no.",
    },
    "connection_slow": {
        "te": "ప్రస్తుతం కనెక్షన్ నెమ్మదిగా ఉంది. దయచేసి కాసేపు ఆగి మళ్ళీ ప్రయత్నించండి.",
        "hi": "अभी कनेक्शन धीमा है। कृपया थोड़ी देर बाद फिर कोशिश कीजिए।",
        "en": "The connection is slow right now. Please wait a moment and try again.",
    },
    "dormant": {
        "te": "నేను ఇక్కడే ఉన్నాను. మీరు సిద్ధంగా ఉన్నప్పుడు ఏదైనా చెప్పండి.",
        "hi": "सारथी यहीं है। जब भी आप तैयार हों, कुछ बोलिए।",
        "en": "I am still here. Say something whenever you are ready.",
    },
    "signin_needed": {
        "te": "అమెజాన్ మిమ్మల్ని సైన్ ఇన్ చేయమని అడుగుతోంది. అమెజాన్ ట్యాబ్ తెరిచాను. మీరు సైన్ ఇన్ చేశాక నేను కొనసాగిస్తాను.",
        "hi": "अमेज़न आपसे साइन इन करने को कह रहा है। अमेज़न टैब खोल दिया गया है। साइन इन के बाद काम आगे चलेगा।",
        "en": "Amazon wants you to sign in. I have opened the Amazon tab for you. I will carry on once you have signed in.",
    },
    # Extension progress, by stage (packages/protocol Stage). The extension's own message has details these leave out.
    "progress_opening_site": {
        "te": "అమెజాన్ తెరుస్తున్నాను.",
        "hi": "अमेज़न खोला जा रहा है।",
        "en": "Opening Amazon.",
    },
    "progress_opening_cart": {
        "te": "మీ అమెజాన్ కార్ట్ తెరుస్తున్నాను.",
        "hi": "आपका अमेज़न कार्ट खोला जा रहा है।",
        "en": "Opening your Amazon cart.",
    },
    "progress_searching": {
        "te": "అమెజాన్‌లో వెతుకుతున్నాను.",
        "hi": "अमेज़न पर खोज जारी है।",
        "en": "Searching Amazon.",
    },
    "progress_reading_results": {
        "te": "ఫలితాలు చదువుతున్నాను.",
        "hi": "नतीजे पढ़े जा रहे हैं।",
        "en": "Reading the results.",
    },
    "progress_reading_cart": {
        "te": "మీ కార్ట్ చదువుతున్నాను.",
        "hi": "आपका कार्ट पढ़ा जा रहा है।",
        "en": "Reading your cart.",
    },
    "progress_reading_more": {
        "te": "మరిన్ని ఫలితాలు చదువుతున్నాను.",
        "hi": "और नतीजे पढ़े जा रहे हैं।",
        "en": "Reading more results.",
    },
    "progress_ranking": {
        "te": "మంచి ఎంపికలను ఎంచుకుంటున్నాను.",
        "hi": "सबसे अच्छे विकल्प चुने जा रहे हैं।",
        "en": "Picking the best options.",
    },
    "progress_opening_product": {
        "te": "ఉత్పత్తి పేజీని తెరుస్తున్నాను.",
        "hi": "प्रोडक्ट का पेज खोला जा रहा है।",
        "en": "Opening the product page.",
    },
    "progress_reading_details": {
        "te": "వివరాలు చదువుతున్నాను.",
        "hi": "पूरी जानकारी पढ़ी जा रही है।",
        "en": "Reading the details.",
    },
    "progress_adding": {
        "te": "దీన్ని మీ కార్ట్‌లో చేరుస్తున్నాను.",
        "hi": "इसे आपके कार्ट में जोड़ा जा रहा है।",
        "en": "Adding it to your cart.",
    },
    "progress_verifying": {
        "te": "ఇది మీ కార్ట్‌లో ఉంది.",
        "hi": "यह आपके कार्ट में है।",
        "en": "It is in your cart.",
    },
    "progress_still_working": {
        "te": "ఇంకా పని చేస్తున్నాను.",
        "hi": "काम अभी जारी है।",
        "en": "Still working on it.",
    },
    "progress_resumed": {
        "te": "ధన్యవాదాలు. కొనసాగిస్తున్నాను.",
        "hi": "धन्यवाद। काम आगे बढ़ रहा है।",
        "en": "Thanks. Carrying on.",
    },
}
