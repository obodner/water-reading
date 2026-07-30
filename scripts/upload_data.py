import firebase_admin
from firebase_admin import credentials, firestore
import pandas as pd
import os
import sys

# ==========================================
# CONFIGURATION
# ==========================================
# Path to your Service Account JSON file. 
# Update this if you move the file or allow passing as argument.
DEFAULT_CRED_PATH = r"C:\Users\orenb\Downloads\water-reading-83ba5-firebase-adminsdk-fbsvc-19072d598e.json"
CSV_FILE_PATH = "data.csv" # Expected file name in the same folder, or change here

def init_firestore():
    """Initialize Firebase Admin SDK"""
    if not os.path.exists(DEFAULT_CRED_PATH):
        print(f"Error: Certificate file not found at {DEFAULT_CRED_PATH}")
        print("Please verify the path to your serviceAccountKey.json")
        sys.exit(1)

    cred = credentials.Certificate(DEFAULT_CRED_PATH)
    try:
        firebase_admin.get_app()
    except ValueError:
        firebase_admin.initialize_app(cred)
    
    return firestore.client()

def parse_month_key(key):
    """Helper to sort MM_YY keys correctly"""
    try:
        parts = key.split('_')
        if len(parts) != 2: return (0, 0)
        return (int(parts[1]), int(parts[0])) # (Year, Month) for sorting
    except:
        return (0, 0)

def main():
    db = init_firestore()
    collection_ref = db.collection('consumers')

    # check if file exists
    if len(sys.argv) > 1:
        csv_path = sys.argv[1]
    else:
        csv_path = CSV_FILE_PATH

    if not os.path.exists(csv_path):
        print(f"Error: Data file not found at {csv_path}")
        print("Usage: python upload_data.py <path_to_csv>")
        return

    encodings_to_try = ['utf-8', 'cp1255', 'windows-1255', 'latin1']
    df = None
    
    for enc in encodings_to_try:
        try:
            print(f"Trying to read with encoding: {enc}...")
            df = pd.read_csv(csv_path, dtype=str, encoding=enc)
            print(f"Success! Read {len(df)} rows.")
            break
        except UnicodeDecodeError:
            continue
        except Exception as e:
            print(f"Error reading with {enc}: {e}")
            
    if df is None:
        print("Failed to read CSV with common encodings. Please save the file as UTF-8 CSV.")
        return

    # Define fixed columns
    fixed_cols = ['serial_number', 'house_number', 'name', 'meter_number', 'note']
    
    # Identify reading columns (All columns that are NOT fixed cols)
    reading_cols = [c for c in df.columns if c not in fixed_cols]
    
    # Sort reading columns chronologically (assuming MM_YY format)
    reading_cols.sort(key=parse_month_key)
    
    print(f"Found {len(df)} records.")
    print(f"Identified months: {reading_cols}")

    batch = db.batch()
    batch_count = 0
    total_uploaded = 0

    for index, row in df.iterrows():
        # 1. Build Base Document
        doc_data = {
            'serial_number': str(row.get('serial_number', '')),
            'house_number': str(row.get('house_number', '')),
            'name': str(row.get('name', '')),
            'meter_number': str(row.get('meter_number', '')),
            'note': str(row.get('note', '') if pd.notna(row.get('note')) else ''),
            'readings': {},
            'consumptions': {}
        }

        # 2. Process Readings & Calculate Consumption
        readings = {}
        consumptions = {}
        
        sorted_keys = reading_cols
        
        for i, key in enumerate(sorted_keys):
            val_str = row[key]
            
            # Skip empty values
            if pd.isna(val_str) or str(val_str).strip() == '':
                continue
                
            try:
                current_val = int(float(val_str)) # Handle "100.0" or "100"
                readings[key] = current_val
                
                # Calculate Consumption (Current - Previous)
                # Find previous available reading in the sorted list
                if i > 0:
                    prev_key = sorted_keys[i-1]
                    if prev_key in readings:
                        diff = current_val - readings[prev_key]
                        consumptions[key] = max(0, diff) # Ensure no negative consumption
                    else:
                        consumptions[key] = 0 # No prev reading found
                else:
                    # First month in the file
                    consumptions[key] = 0
                    
            except ValueError:
                print(f"Warning: Invalid reading value '{val_str}' for {doc_data['name']} in {key}")

        doc_data['readings'] = readings
        doc_data['consumptions'] = consumptions

        # 3. Add to Batch
        # Use serial_number as ID if unique, otherwise auto-id? 
        # Using auto-id is safer unless we are sure serial is unique and url-safe.
        # Let's use auto-id but maybe store a map to check duplicates if needed.
        new_doc_ref = collection_ref.document() 
        batch.set(new_doc_ref, doc_data)
        
        batch_count += 1
        total_uploaded += 1
        
        # Firestore batch limit is 500
        if batch_count >= 400:
            print(f"Committing batch of {batch_count} records...")
            batch.commit()
            batch = db.batch()
            batch_count = 0

    # Commit remaining
    if batch_count > 0:
        print(f"Committing final batch of {batch_count} records...")
        batch.commit()

    print("Success! Upload Complete.")

if __name__ == "__main__":
    main()
