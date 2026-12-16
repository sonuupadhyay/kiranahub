import { useState } from 'react';
import { MapPin, Plus, X } from 'lucide-react';
import { Button } from './Primitives';

interface ServiceablePincodeInputProps {
  pincodes: string[];
  onChange: (next: string[]) => void;
  businessPincode?: string;
  helperText?: string;
}

export function ServiceablePincodeInput({
  pincodes,
  onChange,
  businessPincode,
  helperText = 'Customers located in these pincodes will be able to discover and purchase your products.',
}: ServiceablePincodeInputProps) {
  const [inputPin, setInputPin] = useState('');
  const [pinError, setPinError] = useState('');

  const handleAdd = () => {
    const clean = inputPin.trim();
    if (!/^\d{6}$/.test(clean)) {
      setPinError('Enter a valid 6-digit Indian pincode (e.g. 462002).');
      return;
    }
    if (pincodes.includes(clean)) {
      setPinError(`Pincode ${clean} is already in your serviceable list.`);
      return;
    }
    setPinError('');
    onChange([...pincodes, clean]);
    setInputPin('');
  };

  const handleRemove = (pin: string) => {
    if (pincodes.length <= 1) {
      setPinError('Keep at least one serviceable delivery pincode.');
      return;
    }
    setPinError('');
    onChange(pincodes.filter((p) => p !== pin));
  };

  return (
    <div className="p-4 rounded-2xl bg-sky-50/60 border border-sky-200 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-extrabold text-blue-950 uppercase tracking-wide flex items-center gap-1.5">
            <MapPin className="w-4 h-4 text-blue-600" /> Serviceable Delivery Pincodes
          </h3>
          <p className="text-[11px] text-slate-600 mt-0.5">{helperText}</p>
        </div>
        <span className="px-2.5 py-0.5 rounded-full bg-white border border-sky-200 text-[11px] font-bold text-blue-700">
          {pincodes.length} {pincodes.length === 1 ? 'Pincode' : 'Pincodes'} Active
        </span>
      </div>

      {/* Add 6-digit Pincode row */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          inputMode="numeric"
          maxLength={6}
          value={inputPin}
          onChange={(e) => {
            setPinError('');
            setInputPin(e.target.value.replace(/\D/g, ''));
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleAdd();
            }
          }}
          placeholder="Enter 6-digit pincode (e.g. 462002)"
          className="flex-1 min-w-[200px] h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm font-mono focus:ring-2 focus:ring-blue-500 outline-none"
        />
        <Button type="button" size="sm" onClick={handleAdd}>
          <Plus className="w-4 h-4 mr-1" /> Add Pincode
        </Button>
      </div>

      {pinError && <p className="text-xs font-bold text-rose-600">{pinError}</p>}

      {/* Removable Pincode Chips */}
      <div className="flex flex-wrap gap-2">
        {pincodes.map((pin) => {
          const isHq = Boolean(businessPincode && pin === businessPincode);
          return (
            <span
              key={pin}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-bold border shadow-2xs ${
                isHq
                  ? 'bg-blue-600 text-white border-blue-700'
                  : 'bg-white text-slate-800 border-slate-200'
              }`}
            >
              <span>{pin}</span>
              {isHq && <span className="text-[9px] font-sans uppercase opacity-90">(HQ)</span>}
              <button
                type="button"
                aria-label={`Remove pincode ${pin}`}
                onClick={() => handleRemove(pin)}
                className={`ml-0.5 rounded-full p-0.5 transition ${
                  isHq ? 'hover:bg-blue-500 text-white' : 'hover:bg-rose-50 text-slate-500 hover:text-rose-600'
                }`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </span>
          );
        })}
      </div>
    </div>
  );
}
