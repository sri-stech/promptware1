/** Bilingual English & Tamil (தமிழ்) dictionary for Chennai Disaster Intelligence. */

export const TRANSLATIONS = {
  en: {
    appTitle: "Chennai Disaster Intelligence",
    appSubtitle: "Generative AI & 11-Agent Emergency Assessment Platform",
    signInBtn: "Sign In / Switch Role",
    rolePrefix: "Role",
    tabOverview: "GIS & 3D Twin",
    tabRoleDash: "Role Dashboard",
    tabBasins: "4 Basins & Hydrology",
    tabAI: "GenAI RAG Assistant",
    publicPortalTitle: "Public / Citizen Disaster Portal (Tamil & English)",
    submitObsBtn: "Submit Location Observation",
    advisoriesTitle: "Verified Public Advisories & Relief Centres",
  },
  ta: {
    appTitle: "சென்னை பேரிடர் நுண்ணறிவு தளம்",
    appSubtitle: "செயற்கை நுண்ணறிவு & 11-முகவர் அவசர மதிப்பீட்டு அமைப்பு",
    signInBtn: "உள்நுழைக / பங்கு மாற்றம்",
    rolePrefix: "பங்கு",
    tabOverview: "GIS & 3D வரைபடம்",
    tabRoleDash: "பங்கு கட்டுப்பாட்டு பலகை",
    tabBasins: "4 நதிப் படுகைகள்",
    tabAI: "AI உதவியாளர்",
    publicPortalTitle: "பொதுமக்கள் பேரிடர் தகவல் தளம் (தமிழ் & ஆங்கிலம்)",
    submitObsBtn: "இருப்பிடத் தகவலை சமர்ப்பிக்கவும்",
    advisoriesTitle: "அங்கீகரிக்கப்பட்ட பொது அறிவிப்புகள் & நிவாரண மையங்கள்",
  },
};

export function t(lang, key) {
  const dict = TRANSLATIONS[lang] || TRANSLATIONS.en;
  return dict[key] || TRANSLATIONS.en[key] || key;
}
