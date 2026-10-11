"""Fixed lines the web app plays from pre-recorded WAVs (scripts/bake_prompts.py). 7 keys × 3 languages.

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
    "goodbye": {
        "te": "సారథితో షాపింగ్ చేసినందుకు ధన్యవాదాలు. మళ్ళీ కలుద్దాం!",
        "hi": "सारथी के साथ खरीदारी के लिए धन्यवाद। फिर मिलेंगे!",
        "en": "Thank you for shopping with Saarathi. Goodbye!",
    },
    "press_space": {
        "te": "మాట్లాడేటప్పుడు స్పేస్ బార్‌ను నొక్కి పట్టుకోండి, తర్వాత వదలండి.",
        "hi": "बोलते समय स्पेस बार दबाकर रखिए, फिर छोड़ दीजिए।",
        "en": "Hold the space bar while you speak, then let go.",
    },
    "signin_needed": {
        "te": "అమెజాన్ మిమ్మల్ని సైన్ ఇన్ చేయమని అడుగుతోంది. అమెజాన్ ట్యాబ్ తెరిచాను. మీరు సైన్ ఇన్ చేశాక నేను కొనసాగిస్తాను.",
        "hi": "अमेज़न आपसे साइन इन करने को कह रहा है। अमेज़न टैब खोल दिया गया है। साइन इन के बाद काम आगे चलेगा।",
        "en": "Amazon wants you to sign in. I have opened the Amazon tab for you. I will carry on once you have signed in.",
    },
}
