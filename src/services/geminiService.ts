import { GoogleGenerativeAI } from "@google/generative-ai";

// For production, this should be an environment variable or a secure backend call.
const API_KEY = import.meta.env.VITE_GEMINI_API_KEY || "";
const genAI = new GoogleGenerativeAI(API_KEY);

export const summarizeProtocols = async (protocolTexts: string[]): Promise<string> => {
    if (!API_KEY) {
        throw new Error("מפתח API של Gemini חסר. אנא הגדר VITE_GEMINI_API_KEY.");
    }

    const model = genAI.getGenerativeModel({ model: "gemini-3-flash-preview" });

    const prompt = `
מצורף/ים ${protocolTexts.length} פרוטוקול/ים של גופי היישוב ריחן.
עליך ליצור תקציר עבור תושבי היישוב שיישלח כהודעת ווטסאפ.

**דגש חשוב:** החזר אך ורק את טקסט התקציר הסופי. אל תוסיף הקדמות, הסברים, או סגירים מעבר למה שנתבקש. התוצאה צריכה להיות מוכנה להעתקה והדבקה לווטסאפ. 

**הנחיות לפורמט:**
1. השתמש בכוכבית בודדת (*) להדגשות (כמו בווטסאפ) ואל תשתמש בכוכביות כפולות (**).
2. השתמש במקף (-) עבור בולטים (נקודות ברשימה) ואל תשתמש בכוכביות עבור בולטים.
3. זהה את שם הגוף המקיים את הישיבה (למשל "ועד מקומי", "אגודת המתיישבים" וכו') מתוך הטקסט של כל פרוטוקול.

**הנחיות לתוכן:**
- אם מצורף פרוטוקול אחד: סכם את ההחלטות והנושאים העיקריים שלו בצורה ברורה ותמציתית.
- אם מצורפים שני פרוטוקולים: ציין קודם את הנושאים המשותפים לשניהם, ולאחר מכן פרט נושאים ייחודיים לכל אחד מהם (תוך ציון שם הפרוטוקול המתאים).

**מבנה ההודעה:**
הוסף את ה header:
*עדכון מפרוטוקל* 📋🌟
(_באדיבות מערכת *פרוטוקל*_)
🗓️ תאריך: <<התאריך מתוך המסמך/ים>>

ובסוף ההודעה:
*🟣 בברכה, ועד ריחן*
להבהרות או שאלות – ניתן לפנות לכתובת * ✉️ mankal@rehan.co.il*
📂 לפירוט מלא נא לפתוח את קבצי הפרוטוקולים

הנה הטקסטים מהפרוטוקול/ים:
${protocolTexts.map((text, i) => `--- פרוטוקול ${i + 1} ---\n${text}`).join('\n\n')}
`;

    const result = await model.generateContent(prompt);
    const response = await result.response;
    let text = response.text();
    
    // Safety check 1: replace any remaining double asterisks with single ones for WhatsApp
    text = text.replace(/\*\*/g, '*');

    // Safety check 2: replace asterisks used as bullets at the start of lines with hyphens
    text = text.replace(/^\s*\*\s+/gm, '- ');
    
    return text;
};
