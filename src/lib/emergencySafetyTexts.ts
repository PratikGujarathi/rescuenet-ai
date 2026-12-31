export type EmergencyType = 'not_breathing' | 'collapse' | 'fire' | 'flood' | 'medical' | 'general';
export type EmergencyLang = 'en' | 'hi' | 'gu' | 'hinglish';

export const FIXED_EMERGENCY_TEXTS: Record<EmergencyType, Record<EmergencyLang, string>> = {
  not_breathing: {
    en: 'Call 108 or 112 now, put the phone on speaker and follow their instructions. Lay the person on their back on a firm floor. For an adult, push hard and fast in the centre of the chest, 100-120 times a minute, about 5-6 cm deep, until help arrives. If they drowned or are a child and you are trained, also give rescue breaths.',
    hi: 'अभी 108 या 112 पर कॉल करें, फ़ोन स्पीकर पर रखें और उनके निर्देशों का पालन करें। व्यक्ति को सख़्त फ़र्श पर पीठ के बल लिटाएँ। वयस्क के लिए, छाती के बीच में ज़ोर से और तेज़ दबाएँ — एक मिनट में 100-120 बार, लगभग 5-6 सेमी गहरा — जब तक मदद न पहुँचे। अगर वे डूबे हैं या बच्चा है और आप प्रशिक्षित हैं, तो बचाव साँस (rescue breaths) भी दें।',
    gu: 'હમણાં જ 108 અથવા 112 પર કોલ કરો, ફોન સ્પીકર પર રાખો અને તેમની સૂચનાઓનું પાલન કરો. વ્યક્તિને સખત ભોંય પર પીઠના બળે સુવડાવો. પુખ્ત વ્યક્તિ માટે, મદદ આવે ત્યાં સુધી છાતીની વચ્ચે જોરથી અને ઝડપથી દબાવો — મિનિટમાં 100-120 વાર, આશરે 5-6 સેમી ઊંડું. જો તેઓ ડૂબ્યા હોય અથવા બાળક હોય અને તમે તાલીમ પામેલા હો, તો બચાવ શ્વાસ (rescue breaths) પણ આપો.',
    hinglish:
      'Abhi 108 ya 112 par call karein, phone speaker par rakhein aur unke nirdesh follow karein. Vyakti ko sakht farsh par peeth ke bal litayein. Adult ke liye, chhati ke beech mein zor se aur tez dabayein — ek minute mein 100-120 baar, lagbhag 5-6 cm gehra — jab tak madad na aaye. Agar woh doobe hain ya baccha hai aur aap trained hain, to rescue breaths bhi dein.',
  },
  collapse: {
    en: 'Call 112 now, ambulance 108. Stay away from the damaged building. Do not move heavy debris yourself. Call out and listen for people, and show rescuers where they were. If you are trapped, cover your mouth, tap on a pipe or wall, and save your phone battery.',
    hi: 'अभी 112 पर कॉल करें, एम्बुलेंस 108। क्षतिग्रस्त इमारत से दूर रहें। भारी मलबा खुद न हटाएँ। लोगों को आवाज़ दें और सुनने की कोशिश करें, और बचाव दल को बताएँ कि वे कहाँ थे। अगर आप फँसे हैं, तो मुँह ढक लें, किसी पाइप या दीवार पर थपथपाएँ, और फ़ोन की बैटरी बचाएँ।',
    gu: 'હમણાં જ 112 પર કોલ કરો, એમ્બ્યુલન્સ 108. નુકસાન પામેલી ઇમારતથી દૂર રહો. ભારે કાટમાળ જાતે ખસેડશો નહીં. લોકોને બૂમ પાડો અને સાંભળવાની કોશિશ કરો, અને બચાવ ટુકડીને બતાવો કે તેઓ ક્યાં હતા. જો તમે ફસાયેલા હો, તો મોં ઢાંકી લો, કોઈ પાઇપ કે દીવાલ પર ટકોરા મારો, અને ફોનની બેટરી બચાવો.',
    hinglish:
      'Abhi 112 par call karein, ambulance 108. Tooti ya nuksaan wali building se door rahein. Bhaari malba khud na hatayein. Logon ko awaaz dein aur sunein, aur rescue team ko batayein ki woh kahan the. Agar aap phanse hain, to muh dhank lein, kisi pipe ya deewar par thap-thapayein, aur phone ki battery bachayein.',
  },
  flood: {
    hinglish: [
      'Abhi 112 par call karein. Ambulance ke liye 108.',
      '1. Upar ki manzil ya unchi jagah par jayein, agar bina behte paani me utre ja sakte hon.',
      '2. Behte ya gehre paani me na utrein.',
      '3. Bijli ka main switch tabhi band karein jab aap sookhi jagah par hon.',
      '4. Jo phansa ya ghayal hai, use khatre ke bina na hila sakein to saath rahein aur rescue ka intezaar karein.',
      '5. Phone ki battery bachayein aur apni location batayein.',
    ].join('\n'),
    en: [
      'Call 112 now. For an ambulance, call 108.',
      '1. Move to an upper floor or higher ground if you can reach it without entering moving water.',
      '2. Do not walk, swim, or drive through moving or deep water.',
      '3. Turn off the main electricity switch only if you are standing in a dry place.',
      '4. If someone is trapped or injured and cannot be moved safely, stay with them and wait for rescue.',
      '5. Save your phone battery and share your exact location with emergency services.',
    ].join('\n'),
    hi: [
      'अभी 112 पर कॉल करें। एम्बुलेंस के लिए 108।',
      '1. अगर बहते पानी में उतरे बिना जा सकते हों, तो ऊपर की मंज़िल या ऊँची जगह पर जाएँ।',
      '2. बहते या गहरे पानी में न उतरें।',
      '3. बिजली का मुख्य स्विच तभी बंद करें जब आप सूखी जगह पर हों।',
      '4. जो फँसा या घायल है, उसे बिना ख़तरे के न हिला सकें तो उसके साथ रहें और बचाव दल का इंतज़ार करें।',
      '5. फ़ोन की बैटरी बचाएँ और आपातकालीन सेवाओं को अपनी सटीक लोकेशन बताएँ।',
    ].join('\n'),
    gu: [
      'હમણાં જ 112 પર કોલ કરો. એમ્બ્યુલન્સ માટે 108.',
      '1. જો વહેતા પાણીમાં ઉતર્યા વગર જઈ શકતા હો, તો ઉપરના માળે અથવા ઊંચી જગ્યાએ જાઓ.',
      '2. વહેતા અથવા ઊંડા પાણીમાં ઉતરશો નહીં.',
      '3. વીજળીનો મેઈન સ્વિચ ત્યારે જ બંધ કરો જ્યારે તમે સૂકી જગ્યાએ ઊભા હો.',
      '4. જે ફસાયેલું કે ઘાયલ હોય તેને જોખમ વગર ખસેડી ન શકાય, તો તેની સાથે રહો અને બચાવ ટુકડીની રાહ જુઓ.',
      '5. ફોનની બેટરી બચાવો અને ઇમરજન્સી સેવાઓને તમારું ચોક્કસ લોકેશન જણાવો.',
    ].join('\n'),
  },
  fire: {
    hinglish: [
      'Abhi 112 par call karein. Ambulance ke liye 108.',
      '1. Turant bahar nikal jayein — saaman lene ke liye wapas na jayein.',
      '2. Dhuye se bachne ke liye jhukkar ya rengkar bahar niklein.',
      '3. Lift (elevator) ka istemal bilkul na karein — sirf seedhiyon se jayein.',
      '4. Agar kapdon me aag lag jaye to rukein, zameen par letein aur ludhkein.',
      '5. Darwaza kholne se pehle hath ke peeche se chhukar dekhein; garam ho to na kholein.',
    ].join('\n'),
    en: [
      'Call 112 now. For an ambulance, call 108.',
      '1. Get out immediately — do not go back inside for belongings.',
      '2. Stay low to the floor to avoid smoke and breathe cleaner air.',
      '3. Do not use the lift (elevator) — use the stairs only.',
      '4. If clothes catch fire: stop, drop to the ground, and roll.',
      '5. Check closed doors with the back of your hand; if a door feels hot, do not open it.',
    ].join('\n'),
    hi: [
      'अभी 112 पर कॉल करें। एम्बुलेंस के लिए 108।',
      '1. तुरंत बाहर निकलें — सामान लेने के लिए अंदर वापस न जाएँ।',
      '2. धुएँ से बचने के लिए झुककर या रेंगकर बाहर निकलें।',
      '3. लिफ्ट का इस्तेमाल बिल्कुल न करें — केवल सीढ़ियों का उपयोग करें।',
      '4. अगर कपड़ों में आग लग जाए तो रुकें, ज़मीन पर लेटें और लुढ़कें।',
      '5. बंद दरवाज़ा खोलने से पहले हाथ के पिछले हिस्से से छूकर देखें; गर्म हो तो न खोलें।',
    ].join('\n'),
    gu: [
      'હમણાં જ 112 પર કોલ કરો. એમ્બ્યુલન્સ માટે 108.',
      '1. તરત જ બહાર નીકળી જાઓ — સામાન લેવા અંદર પાછા જશો નહીં.',
      '2. ધુમાડાથી બચવા માટે નીચા વળીને અથવા સરકીને બહાર નીકળો.',
      '3. લિફ્ટનો ઉપયોગ બિલકુલ કરશો નહીં — ફક્ત સીડીનો ઉપયોગ કરો.',
      '4. જો કપડાંમાં આગ લાગે તો થોભો, જમીન પર સૂઈ જાઓ અને ગબડો.',
      '5. બંધ દરવાજો ખોલતા પહેલા હાથના પાછળના ભાગથી તપાસો; ગરમ હોય તો ખોલશો નહીં.',
    ].join('\n'),
  },
  medical: {
    hinglish: [
      'Abhi 112 par call karein. Ambulance ke liye 108.',
      '1. Ghayal ya bimaar vyakti ko shant aur sthir rakhein; jab tak seedha khatra na ho unhe na hilayein.',
      '2. Unki saans khuli rakhein aur gale ya chhati ke tang kapde dheele kar dein.',
      '3. Behosh vyakti ko paani, khana ya koi dawa bilkul na dein.',
      '4. Khoon beh raha ho to saaf kapde se halka-lagatar dabav dalein.',
      '5. Ambulance aane tak unke saath rahein aur apni sateek location batayein.',
    ].join('\n'),
    en: [
      'Call 112 now. For an ambulance, call 108.',
      '1. Keep the person still and calm; do not move them unless they are in immediate danger.',
      '2. Keep their airway clear so they can breathe freely; loosen tight clothing around the neck or chest.',
      '3. Do not give water, food, or any medicine to someone who is unconscious or drowsy.',
      '4. If there is bleeding, apply gentle steady pressure with a clean cloth.',
      '5. Stay with the person until the ambulance arrives and share your exact location.',
    ].join('\n'),
    hi: [
      'अभी 112 पर कॉल करें। एम्बुलेंस के लिए 108।',
      '1. घायल या बीमार व्यक्ति को शांत और स्थिर रखें; जब तक तुरंत ख़तरा न हो उन्हें न हिलाएँ।',
      '2. उनकी साँस आसानी से चलने दें; गले या छाती के पास के तंग कपड़े ढीले कर दें।',
      '3. बेहोश या सुस्त व्यक्ति को पानी, खाना या कोई दवा बिल्कुल न दें।',
      '4. ख़ून बह रहा हो तो साफ़ कपड़े से हल्का और लगातार दबाव डालें।',
      '5. एम्बुलेंस आने तक उनके साथ रहें और अपनी सटीक लोकेशन बताएँ।',
    ].join('\n'),
    gu: [
      'હમણાં જ 112 પર કોલ કરો. એમ્બ્યુલન્સ માટે 108.',
      '1. ઘાયલ કે બીમાર વ્યક્તિને શાંત અને સ્થિર રાખો; તાત્કાલિક જોખમ ન હોય ત્યાં સુધી ખસેડશો નહીં.',
      '2. તેમને મુક્તપણે શ્વાસ લેવા દો; ગળા કે છાતી પાસેના ચુસ્ત કપડાં ઢીલા કરો.',
      '3. બેહોશ વ્યક્તિને પાણી, ખોરાક કે કોઈ દવા બિલકુલ આપશો નહીં.',
      '4. લોહી વહેતું હોય તો સ્વચ્છ કપડાથી હળવું અને સતત દબાણ આપો.',
      '5. એમ્બ્યુલન્સ આવે ત્યાં સુધી તેમની સાથે રહો અને તમારું ચોક્કસ લોકેશન જણાવો.',
    ].join('\n'),
  },
  general: {
    en: [
      'Call 112 now. For an ambulance, call 108.',
      '1. Move to a safe, open place away from danger if you can do so safely.',
      '2. Do not enter unsafe buildings, fire, smoke, or deep moving water.',
      '3. Stay calm, keep others around you calm, and share your exact location with 112.',
      '4. Save your phone battery until help arrives.',
    ].join('\n'),
    hi: [
      'अभी 112 पर कॉल करें। एम्बुलेंस के लिए 108।',
      '1. अगर सुरक्षित रूप से जा सकते हों, तो ख़तरे से दूर किसी सुरक्षित और खुली जगह पर जाएँ।',
      '2. असुरक्षित इमारत, आग, धुएँ या गहरे बहते पानी में न जाएँ।',
      '3. शांत रहें और 112 पर अपनी सटीक लोकेशन बताएँ।',
      '4. मदद पहुँचने तक फ़ोन की बैटरी बचाएँ।',
    ].join('\n'),
    gu: [
      'હમણાં જ 112 પર કોલ કરો. એમ્બ્યુલન્સ માટે 108.',
      '1. જો સુરક્ષિત રીતે જઈ શકો, તો જોખમથી દૂર સુરક્ષિત અને ખુલ્લી જગ્યાએ જાઓ.',
      '2. અસુરક્ષિત ઇમારત, આગ, ધુમાડા કે ઊંડા વહેતા પાણીમાં જશો નહીં.',
      '3. શાંત રહો અને 112 પર તમારું ચોક્કસ લોકેશન જણાવો.',
      '4. મદદ આવે ત્યાં સુધી ફોનની બેટરી બચાવો.',
    ].join('\n'),
    hinglish: [
      'Abhi 112 par call karein. Ambulance ke liye 108.',
      '1. Agar surakshit ho to khatre se door kisi safe aur khuli jagah par jayein.',
      '2. Asurakshit building, aag, dhuye ya gehre behte paani me na jayein.',
      '3. Shant rahein aur 112 par apni sateek location batayein.',
      '4. Madad aane tak phone ki battery bachayein.',
    ].join('\n'),
  },
};

export const REQUEST_HELP_LABELS: Record<EmergencyLang, string> = {
  en: 'Request Help',
  hi: 'मदद माँगें',
  gu: 'મદદ માગો',
  hinglish: 'Madad maangein (Request Help)',
};

export function detectEmergencyLanguage(text: string): EmergencyLang {
  if (/[\u0A80-\u0AFF]/.test(text)) {
    return 'gu';
  }
  if (/[\u0900-\u097F]/.test(text)) {
    return 'hi';
  }
  const lower = text.toLowerCase();
  const hinglishPattern =
    /\b(abhi|pani|paani|baadh|badh|doob|dub|dubi|fasa|fasi|fas|phansa|phansi|phas|gaya|gayi|gaye|bachao|bachavo|madad|chahiye|aag|dhua|dhuwa|malba|malbe|imarat|makaan|gir|dhah|dhas|dab|dabe|dabi|dataya|dharashayi|bhukamp|khoon|behosh|saans|shwas|ghayal|chot|dard|manzil|bijli|upar|bahar|ghar|mere|mera|meri|hum|hame|ham|log|hai|hain|nahi|nahin|nathi|che|chhe|kya|kaise|karo|karein|hoon|hu|raha|rahi|rahe|bhai|yaar|koi|karna|lag|laga|lagi|padi|thay|thayi|nathi|chalti|chal|bhar|bhara)\b/;
  if (hinglishPattern.test(lower)) {
    return 'hinglish';
  }
  return 'en';
}

export function isEmergencyMessage(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    /\b(trapped|stuck under|buried|not breathing|no breathing|stopped breathing|stop breathing|can'?t breathe|cannot breathe|no breath|no pulse|unconscious|bleeding|heart attack|chest pain|seizure|fracture|choking|stroke|fainted|severe injury|injured|injury|wound|drowning|drown|flood|flooded|flooding|rising water|swept away|fire|burning|flames?|smoke|cylinder blast|explosion|collapse|collapsed|collapsing|caved in|building fell|wall fell|roof fell|earthquake|malba|malbe|debris|rubble|dabe hain|dabe hue|dab gaye|dab gaya|gir gayi|gir gaya|gir gaye|dhah gayi|dhah gaya|dhas gaya|dharashayi|dataya|bhukamp|padi gayi|padi gayu|help me now|save us|emergency now|emergency|in danger|fas gaya|fasi hui|fansi|fas gaye|phansa|phansi|phas gaye|fasa|khoon|lohi|behosh|saans nahi|saans nhi|saans band|sans nahi|sans band|shwas nahi|shwas nhi|shwas band|shwas nathi|doob raha|doob rahe|paani bhar|pani bhar|baadh|badh|aag lag|aag lagi|jal raha|jal rahi|jal gaya|madad chahiye abhi|bachao|bachavo|dubi|fasi gaya|accident|akasmat|khatra|khatre|dil ka daura)\b/.test(
      lower
    ) ||
    /(सांस\s*नहीं|साँस\s*नहीं|सांस\s*बंद|साँस\s*बंद|सांस\s*रुक|साँस\s*रुक|दम\s*घुट|गिर\s*गई|गिर\s*गया|गिर\s*गए|ढह\s*गई|ढह\s*गया|ढह|धराशायी|मलबा|मलबे|दबे\s*हैं|दबे\s*हुए|दब\s*गए|दब\s*गया|फंस\s*गया|फँसा|फंसे|फस\s*गया|खून\s*बह|खून|बेहोश|दिल\s*का\s*दौरा|हड्डी|दुर्घटना|बाढ़|जलभराव|डूब\s*रहा|डूब\s*रहे|डूब|घायल|चोट\s*लगी|आग\s*लग|आग\s*लगी|आग|धुआँ|सिलेंडर|धमाका|इमारत\s*गिर|मकान\s*गिर|बिल्डिंग\s*गिर|दीवार\s*गिर|छत\s*गिर|भूकंप|बचाओ|आपातकाल|खतरा|શ્વાસ\s*નથી|શ્વાસ\s*બંધ|શ્વાસ\s*અટક|શ્વાસ\s*લેતો\s*નથી|શ્વાસ\s*લેતી\s*નથી|ધરાશાયી|દટાયા|દટાઈ|દટાયેલા|કાટમાળ|પડી\s*ગઈ|પડી\s*ગયું|બિલ્ડિંગ\s*પડ|બિલ્ડીંગ\s*પડ|મકાન\s*પડ|ઇમારત\s*પડ|ઈમારત\s*પડ|દીવાલ\s*પડ|છત\s*પડ|ભૂકંપ|ફસાઈ\s*ગયો|ફસાયા|ફસાયેલ|દબાઈ\s*ગયો|લોહી|બેહોશ|હાર્ટ|અકસ્માત|પૂર|પાણી\s*ભર|ડૂબી|ડૂબ|ઈજા|ઘાયલ|આગ\s*લાગ|આગ|ધુમાડો|સિલિન્ડર|ધડાકો|બચાવો|ઇમરજન્સી|જોખમ)/.test(
      text
    )
  );
}

/**
 * Strict priority order:
 * 1. not_breathing
 * 2. collapse
 * 3. fire
 * 4. flood
 * 5. medical
 * 6. general (never default to flood!)
 */
export function detectEmergencyType(text: string): EmergencyType {
  const lower = text.toLowerCase();

  // 1. Not breathing (highest priority — immediate CPR instructions)
  if (
    /\b(not breathing|no breathing|stopped breathing|stop breathing|can'?t breathe|cannot breathe|no breath|no pulse|saans\s*(nahi|nhi|band)|sans\s*(nahi|nhi|band)|shwas\s*(nahi|nhi|band)|shwas\s*nathi)\b/.test(
      lower
    ) ||
    /(सांस\s*नहीं|साँस\s*नहीं|सांस\s*बंद|साँस\s*बंद|सांस\s*रुक|साँस\s*रुक|શ્વાસ\s*નથી|શ્વાસ\s*બંધ|શ્વાસ\s*અટક|શ્વાસ\s*લેતો\s*નથી|શ્વાસ\s*લેતી\s*નથી)/.test(
      text
    )
  ) {
    return 'not_breathing';
  }

  // 2. Building collapse / debris / buried
  if (
    /\b(collapse|collapsed|collapsing|caved\s*in|debris|rubble|buried|building\s*fell|wall\s*fell|roof\s*fell|earthquake|malba|malbe|imarat\s*gir|building\s*gir|makaan\s*gir|makan\s*gir|deewar\s*gir|chhat\s*gir|gir\s*gayi|gir\s*gaya|gir\s*gaye|dhah\s*gayi|dhah\s*gaya|dhas\s*gay|dab\s*gaye|dab\s*gaya|dabe\s*hain|dabe\s*hue|dataya|dharashayi|bhukamp|padi\s*gayi|padi\s*gayu)\b/.test(
      lower
    ) ||
    /(गिर\s*गई|गिर\s*गया|गिर\s*गए|ढह\s*गई|ढह\s*गया|ढह|धराशायी|मलबा|मलबे|दबे\s*हैं|दबे\s*हुए|दब\s*गए|दब\s*गया|इमारत\s*गिर|मकान\s*गिर|बिल्डिंग\s*गिर|दीवार\s*गिर|छत\s*गिर|भूकंप|ધરાશાયી|દટાયા|દટાઈ|દટાયેલા|કાટમાળ|મકાન\s*પડ|બિલ્ડિંગ\s*પડ|બિલ્ડીંગ\s*પડ|ઇમારત\s*પડ|ઈમારત\s*પડ|દીવાલ\s*પડ|છત\s*પડ|પડી\s*ગઈ|પડી\s*ગયું|ભૂકંપ)/.test(
      text
    )
  ) {
    return 'collapse';
  }

  // 3. Fire
  if (
    /\b(fire|burning|flames?|smoke|cylinder|blast|explosion|aag|jal\s*rah|jal\s*gay|dhua|dhuwa|dhumado)\b/.test(
      lower
    ) ||
    /(आग|जल\s*रह|जल\s*गय|धुआ|धुआँ|सिलेंडर|धमाका|આગ|સળગ|ધુમાડો|સિલિન્ડર|ધડાકો)/.test(text)
  ) {
    return 'fire';
  }

  // 4. Flood / water emergency
  if (
    /\b(flood|flooded|flooding|water|drowning|drown|swept\s*away|rising\s*water|paani|pani|baadh|badh|doob|dub|dubi|barsaat|paani\s*bhar|pur\s*(aav|aa|che|chhe|hai))\b/.test(
      lower
    ) ||
    /(बाढ़|पानी|डूब|जलभराव|बारिश|પૂર|પાણી|ડૂબ|વરસાદ)/.test(text)
  ) {
    return 'flood';
  }

  // 5. Other medical emergency
  if (
    /\b(bleeding|blood|unconscious|heart\s*attack|chest\s*pain|seizure|fracture|choking|stroke|fainted|injured|injury|hurt|wound|accident|khoon|lohi|behosh|ghayal|chot|dard|dil\s*ka\s*daura|ija|akasmat)\b/.test(
      lower
    ) ||
    /(खून|बेहोश|दिल\s*का\s*दौरा|चोट|घायल|हड्डी|दुर्घटना|લોહી|બેહોશ|ઈજા|ઘાયલ|હાર્ટ|અકસ્માત)/.test(
      text
    )
  ) {
    return 'medical';
  }

  // 6. General emergency (never default to flood)
  return 'general';
}

export function getFixedEmergencyText(type: EmergencyType, lang: EmergencyLang): string {
  return FIXED_EMERGENCY_TEXTS[type][lang];
}
