import { initializeApp } from 'firebase/app';
import {
    getFirestore,
    collection,
    getDocs,
    doc,
    updateDoc,
    deleteField
} from 'firebase/firestore';

// Firebase configuration matching src/firebase.ts
const firebaseConfig = {
    apiKey: "AIzaSyDbeHEcJEPLvqe1HQzJAQm9c3iduo7RHYQ",
    authDomain: "water-reading-83ba5.firebaseapp.com",
    projectId: "water-reading-83ba5",
    storageBucket: "water-reading-83ba5.firebasestorage.app",
    messagingSenderId: "443124082884",
    appId: "1:443124082884:web:7437b2ce3b81e95dc3c191",
    measurementId: "G-Z09PHR7QZ3"
};

const args = process.argv.slice(2);
const isDryRun = args.includes('--dry-run');
const targetMonth = args.find(arg => !arg.startsWith('--')) || '12_26';

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

async function clearMonthData() {
    console.log(`Target month key: "${targetMonth}"${isDryRun ? ' (DRY RUN - no changes will be written)' : ''}`);
    console.log('Fetching consumers from Firestore...');

    const snapshot = await getDocs(collection(db, 'consumers'));
    console.log(`Scanned ${snapshot.size} consumer documents.`);

    let matchedCount = 0;
    let updatedCount = 0;

    for (const consumerDoc of snapshot.docs) {
        const data = consumerDoc.data();
        const readings = data.readings || {};
        const consumptions = data.consumptions || {};

        const hasReading = Object.prototype.hasOwnProperty.call(readings, targetMonth);
        const hasConsumption = Object.prototype.hasOwnProperty.call(consumptions, targetMonth);

        if (!hasReading && !hasConsumption) {
            continue;
        }

        matchedCount++;
        const updates = {};
        if (hasReading) {
            updates[`readings.${targetMonth}`] = deleteField();
        }
        if (hasConsumption) {
            updates[`consumptions.${targetMonth}`] = deleteField();
        }

        const label = `${data.name || consumerDoc.id} (meter: ${data.meter_number || '-'})`;
        if (isDryRun) {
            console.log(`[DRY RUN] Would remove ${targetMonth} from ${label}`);
        } else {
            await updateDoc(doc(db, 'consumers', consumerDoc.id), updates);
            updatedCount++;
            console.log(`Removed ${targetMonth} from ${label}`);
        }
    }

    console.log('--- Summary ---');
    console.log(`Consumers with "${targetMonth}" data: ${matchedCount}`);
    if (!isDryRun) {
        console.log(`Consumers updated: ${updatedCount}`);
    }
}

clearMonthData()
    .then(() => {
        console.log('Done.');
        process.exit(0);
    })
    .catch(err => {
        console.error('Failed to clear month data:', err);
        process.exit(1);
    });
