import {
    collection,
    getDocs,
    doc,
    updateDoc,
    addDoc,
    deleteDoc,
    query,
    orderBy,
    setDoc,
    getDoc
} from 'firebase/firestore';
import { db } from '../firebase';

export interface ReadingMap {
    [key: string]: number; // "MM_YY": value
}

export interface Consumer {
    id: string;
    serial_number: string;
    house_number: string;
    name: string;
    meter_number: string;
    note: string;
    type?: 'water' | 'electricity';
    readings: ReadingMap;
    consumptions: ReadingMap;
}

const CONSUMERS_COL = 'consumers';

export const getConsumers = async (): Promise<Consumer[]> => {
    const q = query(collection(db, CONSUMERS_COL), orderBy('serial_number'));
    const snapshot = await getDocs(q);
    return snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
    } as Consumer));
};

export const addConsumer = async (data: Omit<Consumer, 'id' | 'readings' | 'consumptions'>) => {
    await addDoc(collection(db, CONSUMERS_COL), {
        ...data,
        type: data.type || 'water',
        readings: {},
        consumptions: {}
    });
};

export const saveBatchReadings = async (
    monthYear: string,
    updates: { consumerId: string; reading: number; consumption: number }[]
) => {
    const promises = updates.map(async ({ consumerId, reading, consumption }) => {
        const ref = doc(db, CONSUMERS_COL, consumerId);
        await updateDoc(ref, {
            [`readings.${monthYear}`]: reading,
            [`consumptions.${monthYear}`]: consumption
        });
    });

    await Promise.all(promises);
};

export const saveSingleReading = async (
    consumerId: string,
    monthYear: string,
    reading: number,
    consumption: number
) => {
    const ref = doc(db, CONSUMERS_COL, consumerId);
    await updateDoc(ref, {
        [`readings.${monthYear}`]: reading,
        [`consumptions.${monthYear}`]: consumption
    });
};

export const updateConsumer = async (id: string, data: Partial<Omit<Consumer, 'id' | 'readings' | 'consumptions'>>) => {
    const ref = doc(db, CONSUMERS_COL, id);
    await updateDoc(ref, data);
};

export const deleteConsumer = async (id: string) => {
    const ref = doc(db, CONSUMERS_COL, id);
    await deleteDoc(ref);
};

const SEALED_MONTHS_COL = 'sealed_months';

export const sealMonth = async (monthYear: string, type: 'water' | 'electricity' = 'water') => {
    const key = `${monthYear}_${type}`;
    const ref = doc(db, SEALED_MONTHS_COL, key);
    await setDoc(ref, {
        sealedAt: new Date().toISOString(),
        type
    });
};

export const isMonthSealed = async (monthYear: string, type: 'water' | 'electricity' = 'water'): Promise<boolean> => {
    const key = `${monthYear}_${type}`;
    const ref = doc(db, SEALED_MONTHS_COL, key);
    const snap = await getDoc(ref);
    return snap.exists();
};
