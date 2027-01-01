import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

// Helper to extract and evaluate pure emergency helper code from a TS source file
// so we verify BOTH src/lib/emergencySafetyTexts.ts and api/chat.ts directly.
function loadApiChatEmergencyHelpers() {
  const source = fs.readFileSync('server/handlers/chat.ts', 'utf8');
  const start = source.indexOf('type EmergencyType =');
  const end = source.indexOf('const ALLOWED_ROUTES =');
  const detStart = source.indexOf('function detectEmergency(text: string): boolean');
  const detEnd = source.indexOf('function sanitizeContext(raw: unknown)');
  const shStart = source.indexOf('function detectSelfHarm(text: string): boolean');
  const shEnd = source.indexOf('function detectEmergency(text: string): boolean');

  assert(start !== -1 && end !== -1, 'Could not find emergency block in server/handlers/chat.ts');
  assert(detStart !== -1 && detEnd !== -1, 'Could not find detectEmergency in server/handlers/chat.ts');
  assert(shStart !== -1 && shEnd !== -1, 'Could not find detectSelfHarm in server/handlers/chat.ts');

  const snippet = [
    source.slice(start, end),
    source.slice(shStart, shEnd),
    source.slice(detStart, detEnd),
  ]
    .join('\n\n')
    .replace(/type EmergencyType = .*?;/g, '')
    .replace(/type EmergencyLang = .*?;/g, '')
    .replace(/:\s*Record<EmergencyType,\s*Record<EmergencyLang,\s*string>>/g, '')
    .replace(/:\s*Record<EmergencyLang,\s*string>/g, '')
    .replace(/\(text:\s*string\):\s*EmergencyLang/g, '(text)')
    .replace(/\(text:\s*string\):\s*EmergencyType/g, '(text)')
    .replace(/\(text:\s*string\):\s*boolean/g, '(text)');

  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(
    `${snippet}\nthis.api = { FIXED_EMERGENCY_TEXTS, detectEmergencyLanguage, detectEmergencyType, detectEmergency, detectSelfHarm };`,
    sandbox
  );
  return sandbox.api;
}

const clientMod = await import('../src/lib/emergencySafetyTexts.ts');
const serverApi = loadApiChatEmergencyHelpers();

const MATRIX_CASES = [
  // 1. not_breathing
  { type: 'not_breathing', lang: 'en', input: 'My father stopped breathing after falling' },
  { type: 'not_breathing', lang: 'hi', input: 'उन्हें सांस नहीं आ रही है' },
  { type: 'not_breathing', lang: 'gu', input: 'તેમને શ્વાસ નથી આવી રહ્યો' },
  { type: 'not_breathing', lang: 'hinglish', input: 'Unko saans nahi aa rahi hai' },

  // 2. collapse
  { type: 'collapse', lang: 'en', input: 'A building collapsed and people are buried under debris' },
  { type: 'collapse', lang: 'hi', input: 'बिल्डिंग गिर गई है, लोग दबे हैं' },
  { type: 'collapse', lang: 'gu', input: 'બિલ્ડિંગ ધરાશાયી થઈ ગઈ છે, લોકો દટાયા છે' },
  { type: 'collapse', lang: 'hinglish', input: 'Building gir gayi hai, log malbe mein dabe hain' },

  // 3. fire
  { type: 'fire', lang: 'en', input: 'There is a fire and heavy smoke in our apartment' },
  { type: 'fire', lang: 'hi', input: 'हमारे घर में आग लग गई है' },
  { type: 'fire', lang: 'gu', input: 'અમારા ઘરમાં આગ લાગી ગઈ છે' },
  { type: 'fire', lang: 'hinglish', input: 'Hamare ghar mein aag lag gayi hai aur dhua hai' },

  // 4. flood
  { type: 'flood', lang: 'en', input: 'Flood water is entering our house fast' },
  { type: 'flood', lang: 'hi', input: 'घर में बाढ़ का पानी भर रहा है, हम फंस गए हैं' },
  { type: 'flood', lang: 'gu', input: 'ઘરમાં પૂરનું પાણી ભરાઈ રહ્યું છે' },
  { type: 'flood', lang: 'hinglish', input: 'Ghar mein baadh ka paani bhar raha hai' },

  // 5. medical
  { type: 'medical', lang: 'en', input: 'Someone is bleeding heavily after an accident' },
  { type: 'medical', lang: 'hi', input: 'एक्सीडेंट में चोट लगी है और खून बह रहा है' },
  { type: 'medical', lang: 'gu', input: 'અકસ્માતમાં ઈજા થઈ છે અને લોહી વહે છે' },
  { type: 'medical', lang: 'hinglish', input: 'Accident mein behosh ho gaya aur khoon beh raha hai' },

  // 6. general (never default to flood)
  { type: 'general', lang: 'en', input: 'Emergency help me now please' },
  { type: 'general', lang: 'hi', input: 'आपातकाल है, तुरंत बचाओ' },
  { type: 'general', lang: 'gu', input: 'ઇમરજન્સી છે, જલ્દી બચાવો' },
  { type: 'general', lang: 'hinglish', input: 'Bahut bada khatra hai, abhi bachao' },
];

const PRIORITY_CASES = [
  { label: 'not_breathing over collapse', type: 'not_breathing', lang: 'en', input: 'Building collapsed and a man is not breathing' },
  { label: 'not_breathing over flood', type: 'not_breathing', lang: 'en', input: 'Person drowned in flood water and stopped breathing' },
  { label: 'collapse over flood', type: 'collapse', lang: 'en', input: 'Flood water washed in and the building collapsed' },
  { label: 'collapse over fire', type: 'collapse', lang: 'en', input: 'Fire started after the wall collapsed' },
  { label: 'fire over flood', type: 'fire', lang: 'en', input: 'Fire broke out while water was flooding the street' },
  { label: 'collapse over medical', type: 'collapse', lang: 'hi', input: 'मकान ढह गया, मलबे में लोग घायल और दबे हैं' },
  { label: 'unclear never defaults to flood', type: 'general', lang: 'en', input: 'Help me now, we are in danger!' },
];

const GUARD_CASES = [
  { label: 'self-harm not treated as flood/collapse', input: 'मैं आत्महत्या करना चाहता हूँ', expectEmergency: false, expectSelfHarm: true },
  { label: 'non-emergency shelter question', input: 'How do I find a relief shelter near me?', expectEmergency: false, expectSelfHarm: false },
];

let failures = 0;

console.log('=== 24-CASE MATRIX (6 types x 4 languages) ===');
for (const tc of MATRIX_CASES) {
  const cEmerg = clientMod.isEmergencyMessage(tc.input);
  const sEmerg = serverApi.detectEmergency(tc.input);
  const cType = clientMod.detectEmergencyType(tc.input);
  const sType = serverApi.detectEmergencyType(tc.input);
  const cLang = clientMod.detectEmergencyLanguage(tc.input);
  const sLang = serverApi.detectEmergencyLanguage(tc.input);
  const cText = clientMod.getFixedEmergencyText(cType, cLang);
  const sText = serverApi.FIXED_EMERGENCY_TEXTS[sType][sLang];

  const hasNumbers = cText.includes('112') && cText.includes('108');
  const ok =
    cEmerg === true &&
    sEmerg === true &&
    cType === tc.type &&
    sType === tc.type &&
    cLang === tc.lang &&
    sLang === tc.lang &&
    cText === sText &&
    hasNumbers;

  if (!ok) failures++;
  console.log(
    `${ok ? 'PASS' : 'FAIL'} | ${tc.type.padEnd(13)} | ${tc.lang.padEnd(8)} | got=${cType}/${cLang} (srv=${sType}/${sLang}, em=${cEmerg}/${sEmerg}) | "${tc.input}"`
  );
}

console.log('\n=== PRIORITY CHECKS ===');
for (const pc of PRIORITY_CASES) {
  const cEmerg = clientMod.isEmergencyMessage(pc.input);
  const sEmerg = serverApi.detectEmergency(pc.input);
  const cType = clientMod.detectEmergencyType(pc.input);
  const sType = serverApi.detectEmergencyType(pc.input);
  const cLang = clientMod.detectEmergencyLanguage(pc.input);
  const sLang = serverApi.detectEmergencyLanguage(pc.input);
  const ok = cEmerg && sEmerg && cType === pc.type && sType === pc.type && cLang === pc.lang && sLang === pc.lang;
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${pc.label} | got=${cType}/${cLang} (srv=${sType}/${sLang}) | expected=${pc.type}/${pc.lang}`);
}

console.log('\n=== GUARD CHECKS ===');
for (const gc of GUARD_CASES) {
  const cEmerg = clientMod.isEmergencyMessage(gc.input);
  const sEmerg = serverApi.detectEmergency(gc.input);
  const sHarm = serverApi.detectSelfHarm(gc.input);
  const ok = cEmerg === gc.expectEmergency && sEmerg === gc.expectEmergency && sHarm === gc.expectSelfHarm;
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${gc.label} | emergency=${cEmerg}/${sEmerg} selfHarm=${sHarm}`);
}

console.log(`\nSummary: ${failures === 0 ? 'ALL PASSED' : `${failures} FAILED`}`);
if (failures > 0) process.exit(1);
