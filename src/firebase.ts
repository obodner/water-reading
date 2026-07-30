import { initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';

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
export const db = getFirestore(app);
export const auth = getAuth(app);
