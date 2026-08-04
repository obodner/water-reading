import * as pdfjs from 'pdfjs-dist';
import mammoth from 'mammoth';

// Set up worker for PDF.js using local worker from node_modules
import pdfWorker from 'pdfjs-dist/build/pdf.worker.mjs?url';
pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker;

export const extractTextFromFile = async (file: File): Promise<string> => {
    const extension = file.name.split('.').pop()?.toLowerCase();

    if (extension === 'pdf') {
        return extractTextFromPDF(file);
    } else if (extension === 'docx' || extension === 'doc') {
        return extractTextFromWord(file);
    } else if (extension === 'txt') {
        return file.text();
    } else {
        throw new Error('סוג קובץ לא נתמך');
    }
};

const extractTextFromPDF = async (file: File): Promise<string> => {
    const arrayBuffer = await file.arrayBuffer();
    let pdf: pdfjs.PDFDocumentProxy;
    try {
        const loadingTask = pdfjs.getDocument({
            data: arrayBuffer,
            cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.5.207/cmaps/',
            cMapPacked: true,
        });
        pdf = await loadingTask.promise;
    } catch {
        const loadingTask = pdfjs.getDocument({ data: arrayBuffer });
        pdf = await loadingTask.promise;
    }

    let fullText = '';
    for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const textContent = await page.getTextContent();
        const pageText = textContent.items.map((item: any) => item.str || '').join(' ');
        fullText += pageText + '\n';
    }

    return fullText.trim();
};

const extractTextFromWord = async (file: File): Promise<string> => {
    const arrayBuffer = await file.arrayBuffer();
    const result = await mammoth.extractRawText({ arrayBuffer });
    return result.value || '';
};
