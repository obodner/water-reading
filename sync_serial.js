import fs from 'fs';
import { initializeApp } from 'firebase/app';
import { getFirestore, collection, getDocs, doc, updateDoc } from 'firebase/firestore';

const firebaseConfig = {
    apiKey: "AIzaSyDbeHEcJEPLvqe1HQzJAQm9c3iduo7RHYQ",
    authDomain: "water-reading-83ba5.firebaseapp.com",
    projectId: "water-reading-83ba5",
    storageBucket: "water-reading-83ba5.firebasestorage.app",
    messagingSenderId: "443124082884",
    appId: "1:443124082884:web:7437b2ce3b81e95dc3c191",
    measurementId: "G-Z09PHR7QZ3"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

async function sync() {
    console.log("Reading CSV...");
    const content = fs.readFileSync('erp_reading.csv', 'utf-8');
    const lines = content.split('\n').filter(l => l.trim().length > 0);

    // Skip header "שם,סידורי"
    const csvData = [];
    for (let i = 1; i < lines.length; i++) {
        const parts = lines[i].split(',');
        if (parts.length >= 2) {
            const name = parts.slice(0, parts.length - 1).join(',').trim();
            const serial = parts[parts.length - 1].trim();
            csvData.push({ name, serial });
        }
    }

    console.log(`Parsed ${csvData.length} rows from CSV.`);

    console.log("Fetching consumers from Firestore...");
    const snapshot = await getDocs(collection(db, 'consumers'));
    const dbConsumers = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));

    console.log(`Fetched ${dbConsumers.length} consumers from Firestore.`);

    const report = {
        updated: [],
        missingInDB: [], // Has name in CSV, missing in DB
        missingInCSV: [] // Has name in DB, missing in CSV
    };

    const csvNames = new Set(csvData.map(c => c.name));

    // 1. Loop over CSV names
    for (const csvRow of csvData) {
        const matchingDbConsumer = dbConsumers.find(c => c.name.trim() === csvRow.name);
        if (matchingDbConsumer) {
            if (matchingDbConsumer.serial_number !== csvRow.serial) {
                console.log(`Updating ${csvRow.name}: ${matchingDbConsumer.serial_number} -> ${csvRow.serial}`);
                await updateDoc(doc(db, 'consumers', matchingDbConsumer.id), {
                    serial_number: csvRow.serial
                });
                report.updated.push({
                    name: csvRow.name,
                    oldSerial: matchingDbConsumer.serial_number,
                    newSerial: csvRow.serial
                });
            }
        } else {
            report.missingInDB.push(csvRow);
        }
    }

    // 2. Loop over DB names
    for (const dbConsumer of dbConsumers) {
        if (!csvNames.has(dbConsumer.name.trim())) {
            report.missingInCSV.push({
                name: dbConsumer.name,
                dbId: dbConsumer.id,
                serial_number: dbConsumer.serial_number
            });
        }
    }

    console.log("\n--- REPORT ---");
    fs.writeFileSync('sync_report.json', JSON.stringify(report, null, 2));
    console.log("Report written to sync_report.json");
    process.exit(0);
}

sync().catch(console.error);
