import { GoogleGenerativeAI } from "@google/generative-ai";
import { extractTextFromFile } from "./fileExtractionService";

const API_KEY = import.meta.env.VITE_GEMINI_API_KEY || "";
const genAI = new GoogleGenerativeAI(API_KEY);

const fileToGenerativePart = (file: File): Promise<{ inlineData: { data: string; mimeType: string } }> => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
            if (typeof reader.result === 'string') {
                const base64Data = reader.result.split(',')[1];
                const mimeType = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');
                resolve({
                    inlineData: {
                        data: base64Data,
                        mimeType
                    }
                });
            } else {
                reject(new Error("שגיאה בקריאת הקובץ"));
            }
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
};

export const summarizeProtocols = async (input: File[] | string[]): Promise<string> => {
    if (!API_KEY) {
        throw new Error("מפתח API של Gemini חסר. אנא הגדר VITE_GEMINI_API_KEY.");
    }

    if (!input || input.length === 0) {
        throw new Error("לא נבחרו קבצים לסיכום.");
    }

    const contents: any[] = [];
    let fileCount = 0;

    if (typeof input[0] === 'string') {
        const texts = input as string[];
        fileCount = texts.length;
        const textContent = texts.map((text, i) => `--- פרוטוקול ${i + 1} ---\n${text}`).join('\n\n');
        contents.push(textContent);
    } else {
        const files = input as File[];
        fileCount = files.length;
        const textSummaries: string[] = [];

        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            
            // First attempt text extraction to save token quota
            let extractedText = '';
            try {
                extractedText = await extractTextFromFile(file);
            } catch (e) {
                console.warn(`Text extraction skipped for ${file.name}:`, e);
            }

            if (extractedText && extractedText.trim().length > 5) {
                textSummaries.push(`--- קובץ פרוטוקול ${i + 1} (${file.name}) ---\n${extractedText.trim()}`);
            } else {
                // If text extraction yielded no text (scanned PDF/image), send inlineData for OCR
                const part = await fileToGenerativePart(file);
                contents.push(`\n--- קובץ פרוטוקול ${i + 1} (${file.name}) ---\n`);
                contents.push(part);
            }
        }

        if (textSummaries.length > 0) {
            contents.push(textSummaries.join('\n\n'));
        }
    }

    const promptText = `
מצורף/ים ${fileCount} קובץ/קבצי פרוטוקול של גופי היישוב ריחן.
עליך לקרוא את המסמכים/הפרוטוקולים המצורפים וליצור תקציר עבור תושבי היישוב שיישלח כהודעת ווטסאפ.

**דגש חשוב:** החזר אך ורק את טקסט התקציר הסופי. אל תוסיף הקדמות, הסברים, או סגירים מעבר למה שנתבקש. התוצאה צריכה להיות מוכנה להעתקה והדבקה לווטסאפ. 

**הנחיות לפורמט:**
1. השתמש בכוכבית בודדת (*) להדגשות (כמו בווטסאפ) ואל תשתמש בכוכביות כפולות (**).
2. השתמש במקף (-) עבור בולטים (נקודות ברשימה) ואל תשתמש בכוכביות עבור בולטים.
3. זהה את שם הגוף המקיים את הישיבה (למשל "ועד מקומי", "אגודת המתיישבים" וכו') מתוך הטקסט/מסמך של כל פרוטוקול.

**הנחיות לתוכן:**
- אם מצורף פרוטוקול אחד: סכם את ההחלטות והנושאים העיקריים שלו בצורה ברורה ותמציתית.
- אם מצורפים שני פרוטוקולים: ציין קודם את הנושאים המשותפים לשניהם, ולאחר מכן פרט נושאים ייחודיים לכל אחד מהם (תוך ציון שם הפרוטוקול המתאים).

**מבנה ההודעה:**
הוסף את ה header:
*תקציר פרוטוקולים* 📋🌟
(_באדיבות מערכת *פרוטוקל*_)
🗓️ תאריך: <<התאריך מתוך המסמך/ים>>

ובסוף ההודעה:
*🟣 בברכה, ועד ריחן*
להבהרות או שאלות – ניתן לפנות לכתובת * ✉️ mankal@rehan.co.il*
📂 לפירוט מלא נא לפתוח את קבצי הפרוטוקולים
`;

    // Place promptText as first item in contents
    contents.unshift(promptText);

    // Clean valid Google Generative AI model identifiers (prioritizing latest Flash versions)
    const MODELS_TO_TRY = [
        "gemini-2.5-flash",
        "gemini-3-flash-preview",
        "gemini-2.0-flash",
        "gemini-1.5-flash"
    ];
    
    let lastError: any = null;
    let text = "";

    for (const modelName of MODELS_TO_TRY) {
        try {
            const model = genAI.getGenerativeModel({ model: modelName });
            const result = await model.generateContent(contents);
            const response = await result.response;
            text = response.text();
            if (text) break;
        } catch (err: any) {
            console.warn(`Gemini model '${modelName}' call failed:`, err);
            lastError = err;
        }
    }

    if (!text) {
        if (lastError?.message?.includes("429") || lastError?.status === 429) {
            throw new Error("חריגה ממכסת בקשות (Quota Exceeded) משרת Gemini של גוגל. אנא המתן כדקה ונסה שוב.");
        }
        throw new Error(lastError?.message || "שגיאה בתקשורת עם שרת Gemini");
    }
    
    // Safety check 1: replace any remaining double asterisks with single ones for WhatsApp
    text = text.replace(/\*\*/g, '*');

    // Safety check 2: replace asterisks used as bullets at the start of lines with hyphens
    text = text.replace(/^\s*\*\s+/gm, '- ');
    
    return text;
};
