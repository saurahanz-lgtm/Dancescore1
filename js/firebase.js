import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager
} from "firebase/firestore";

const firebaseConfig = {
  apiKey: "AIzaSyD0w3UL98F4Y8Wlo9yRLcSWXythBsybk3w",
  authDomain: "dancescore-7022d.firebaseapp.com",
  projectId: "dancescore-7022d",
  storageBucket: "dancescore-7022d.firebasestorage.app",
  messagingSenderId: "458037777790",
  appId: "1:458037777790:web:765323fa87858c88060f2f",
  measurementId: "G-C23688VEK8"
};

export const firebaseApp = initializeApp(firebaseConfig);
export const auth = getAuth(firebaseApp);
export const db = initializeFirestore(firebaseApp, {
  localCache: persistentLocalCache({
    tabManager: persistentMultipleTabManager()
  })
});
