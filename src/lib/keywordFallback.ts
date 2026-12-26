import type { RequestFlags } from './requestService';
import type { RequestCategory } from './scoring';

export interface LocalizedReason {
  en: string;
  hi: string;
  gu: string;
}

export interface AnalysisResultPayload {
  category: RequestCategory;
  dangerToLife: boolean;
  medicalNeed: boolean;
  vulnerablePeople: boolean;
  reason: LocalizedReason;
  model?: string;
}

const CATEGORY_KEYWORDS: Record<Exclude<RequestCategory, 'other'>, string[]> = {
  rescue: [
    'trapped', 'stranded', 'rescue', 'boat', 'drowning', 'roof', 'terrace', 'flood', 'sweep', 'collapse', 'landslide', 'stuck', 'evacuate', 'rising water',
    'फंस', 'फँस', 'बचाव', 'नाव', 'डूब', 'छत', 'बाढ़', 'बह', 'मलब', 'भूस्खलन', 'निकासी', 'पानी भर',
    'ફસાય', 'બચાવ', 'હોડી', 'બોટ', 'ડૂબ', 'છાપરા', 'ધાબા', 'પૂર', 'તણાય', 'ધસી', 'પાણી ભરાય',
  ],
  medical: [
    'medical', 'doctor', 'ambulance', 'hospital', 'injury', 'injured', 'bleeding', 'heart', 'breathing', 'oxygen', 'medicine', 'insulin', 'dialysis', 'delivery', 'pregnant', 'fever', 'unconscious', 'snake bite', 'fracture',
    'चिकित्सा', 'डॉक्टर', 'एम्बुलेंस', 'अस्पताल', 'घायल', 'खून', 'सांस', 'ऑक्सीजन', 'दवा', 'गर्भवती', 'बेहोश', 'सांप', 'दर्द', 'बीमार',
    'તબીબી', 'ડોક્ટર', 'એમ્બ્યુલન્સ', 'હોસ્પિટલ', 'ઘાયલ', 'લોહી', 'શ્વાસ', 'ઓક્સિજન', 'દવા', 'સગર્ભા', 'બેભાન', 'સાપ', 'માંદ',
  ],
  water: [
    'water', 'drinking water', 'thirst', 'dehydrat', 'tanker', 'clean water',
    'पीने का पानी', 'पानी नहीं', 'प्यास', 'टैंकर', 'शुद्ध पानी', 'पेयजल',
    'પીવાનું પાણી', 'પાણી નથી', 'તરસ', 'ટેન્કર', 'શુદ્ધ પાણી',
  ],
  food: [
    'food', 'hungry', 'starv', 'ration', 'milk', 'meal', 'grocer', 'bread', 'rice', 'baby food',
    'खाना', 'भोजन', 'भूख', 'राशन', 'दूध', 'अनाज', 'रोटी',
    'ખોરાક', 'જમવાનું', 'ભૂખ', 'રાશન', 'દૂધ', 'અનાજ',
  ],
  shelter: [
    'shelter', 'camp', 'homeless', 'house damaged', 'collapsed house', 'no place', 'blanket', 'tent', 'stay', 'displaced',
    'आश्रय', 'शिविर', 'बेघर', 'मकान गिर', 'घर टूट', 'कंबल', 'तंबू', 'रहने की जगह',
    'આશ્રય', 'શિબિર', 'બેઘર', 'મકાન પડ', 'ઘર તૂટ', 'ધાબળા', 'તંબુ', 'રહેવાની જગ્યા',
  ],
  blocked_road: [
    'road blocked', 'blocked road', 'bridge', 'tree fallen', 'debris', 'highway', 'impassable', 'cut off', 'mudslide', 'landslide blocking',
    'सड़क बंद', 'रास्ता बंद', 'पुल टूट', 'पेड़ गिर', 'मलबा', 'हाईवे बंद', 'संपर्क टूटा',
    'રસ્તો બંધ', 'માર્ગ બંધ', 'પુલ તૂટ', 'ઝાડ પડ', 'કાટમાળ', 'હાઇવે બંધ',
  ],
};

const DANGER_KEYWORDS = [
  'life in danger', 'drowning', 'drown', 'trapped', 'rising water', 'swept away', 'collapse', 'collapsed', 'bleeding heavily', 'unconscious', 'chest pain', 'not breathing', 'fire', 'electrocution', 'electric shock', 'urgent rescue', 'die', 'dying', 'submerged', 'chest deep', 'neck deep',
  'जान को खतरा', 'जीवन को खतरा', 'डूब', 'गर्दन तक', 'छाती तक', 'तेज बहाव', 'बेहोश', 'सांस नहीं', 'आग', 'करंट', 'तुरंत बचाव', 'फँस', 'फंस', 'दब गए',
  'જીવને જોખમ', 'ડૂબ', 'ગળા સુધી', 'છાતી સુધી', 'ભારે પ્રવાહ', 'બેભાન', 'શ્વાસ નથી', 'આગ', 'કરંટ', 'તાત્કાલિક બચાવ', 'ફસાય', 'દબાય',
];

const MEDICAL_KEYWORDS = [
  'medical', 'doctor', 'ambulance', 'hospital', 'injury', 'injured', 'bleeding', 'medicine', 'oxygen', 'insulin', 'dialysis', 'asthma', 'heart', 'fracture', 'snake', 'fever', 'sick', 'unconscious', 'pregnant', 'labor', 'delivery',
  'चिकित्सा', 'डॉक्टर', 'एम्बुलेंस', 'अस्पताल', 'घायल', 'खून', 'दवा', 'ऑक्सीजन', 'इंसुलिन', 'सांस', 'सांप', 'बीमार', 'बेहोश', 'प्रसव',
  'તબીબી', 'ડોક્ટર', 'એમ્બ્યુલન્સ', 'હોસ્પિટલ', 'ઘાયલ', 'લોહી', 'દવા', 'ઓક્સિજન', 'ઇન્સ્યુલિન', 'શ્વાસ', 'સાપ', 'માંદ', 'બેભાન', 'પ્રસૂતિ',
];

const VULNERABLE_KEYWORDS = [
  'child', 'children', 'baby', 'infant', 'kid', 'toddler', 'elderly', 'old man', 'old woman', 'senior', 'grandparent', 'pregnant', 'disability', 'disabled', 'handicapped', 'wheelchair', 'newborn',
  'बच्च', 'शिशु', 'बुजुर्ग', 'वृद्ध', 'दादा', 'दादी', 'गर्भवती', 'दिव्यांग', 'नवजात',
  'બાળક', 'બાળકો', 'શિશુ', 'વૃદ્ધ', 'વડીલ', 'દાદા', 'દાદી', 'સગર્ભા', 'દિવ્યાંગ', 'નવજાત',
];

function containsAny(text: string, keywords: string[]): boolean {
  return keywords.some((kw) => text.includes(kw));
}

export function analyzeWithKeywordRules(
  description: string,
  flags: RequestFlags
): AnalysisResultPayload {
  const normalized = description.toLowerCase();

  let category: RequestCategory = 'other';
  let bestHits = 0;

  (Object.keys(CATEGORY_KEYWORDS) as Array<Exclude<RequestCategory, 'other'>>).forEach((cat) => {
    const hits = CATEGORY_KEYWORDS[cat].filter((kw) => normalized.includes(kw)).length;
    if (hits > bestHits) {
      bestHits = hits;
      category = cat;
    }
  });

  // If no keyword hit, infer sensible category from ticked checkboxes
  if (category === 'other') {
    if (flags.lifeInDanger) {
      category = 'rescue';
    } else if (flags.medicalNeed) {
      category = 'medical';
    }
  }

  const dangerToLife = Boolean(flags.lifeInDanger || containsAny(normalized, DANGER_KEYWORDS));
  const medicalNeed = Boolean(flags.medicalNeed || containsAny(normalized, MEDICAL_KEYWORDS));
  const vulnerablePeople = Boolean(
    flags.vulnerableGroup || containsAny(normalized, VULNERABLE_KEYWORDS)
  );

  return {
    category,
    dangerToLife,
    medicalNeed,
    vulnerablePeople,
    reason: {
      en: 'AI unavailable — classified using keyword rules; coordinator review recommended.',
      hi: 'एआई उपलब्ध नहीं है — कीवर्ड नियमों से वर्गीकृत; समन्वयक समीक्षा आवश्यक है।',
      gu: 'AI ઉપલબ્ધ નથી — કીવર્ડ નિયમો દ્વારા વર્ગીકૃત; સંકલનકર્તા સમીક્ષા જરૂરી છે.',
    },
  };
}
