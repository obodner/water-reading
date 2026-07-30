import fs from 'fs';
import { initializeApp } from 'firebase/app';
import { getFirestore, collection, getDocs, doc, updateDoc } from 'firebase/firestore';

// Firebase configuration from src/firebase.ts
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
    console.log("Reading march.csv...");
    const content = fs.readFileSync('march.csv', 'utf-8');
    const lines = content.split('\n').filter(l => l.trim().length > 0);

    const csvData = [];
    for (let i = 0; i < lines.length; i++) {
        const parts = lines[i].split(',');
        if (parts.length >= 2) {
            // Name is everything before the last comma
            const name = parts.slice(0, parts.length - 1).join(',').trim();
            // Serial is the last element
            const serial = parts[parts.length - 1].trim();
            if (name && serial) {
                csvData.push({ name, serial });
            }
        }
    }

    console.log(`Parsed ${csvData.length} rows from CSV.`);

    console.log("Fetching consumers from Firestore...");
    const snapshot = await getDocs(collection(db, 'consumers'));
    const dbConsumers = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));

    console.log(`Fetched ${dbConsumers.length} consumers from Firestore.`);

    const report = {
        updated: [],
        missingInFirestore: [], // Name in CSV, not in Firestore
        missingInCSV: []        // Name in Firestore, not in CSV
    };

    const csvNames = new Set(csvData.map(c => c.name));

    // 1. Loop over CSV and update Firestore
    for (const csvRow of csvData) {
        const matchingDbConsumer = dbConsumers.find(c => c.name && c.name.trim() === csvRow.name);
        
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
            console.warn(`Consumer not found in Firestore: ${csvRow.name}`);
            report.missingInFirestore.push(csvRow);
        }
    }

    // 2. Loop over Firestore and find what's missing in CSV
    for (const dbConsumer of dbConsumers) {
        if (dbConsumer.name && !csvNames.has(dbConsumer.name.trim())) {
            report.missingInCSV.push({
                name: dbConsumer.name,
                dbId: dbConsumer.id,
                serial_number: dbConsumer.serial_number
            });
        }
    }

    console.log("\n--- SYNC SUMMARY ---");
    console.log(`Updated: ${report.updated.length}`);
    console.log(`Missing in Firestore: ${report.missingInFirestore.length}`);
    console.log(`Missing in CSV: ${report.missingInCSV.length}`);

    fs.writeFileSync('sync_march_report.json', JSON.stringify(report, null, 2));
    console.log("\nFull report written to sync_march_report.json");
    process.exit(0);
}

sync().catch(err => {
    console.error("Error during sync:", err);
    process.exit(1);
});
