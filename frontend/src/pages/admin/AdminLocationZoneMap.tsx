import { useMemo, useState } from 'react';
import { ExternalLink, Layers, MapPin, ShieldAlert } from 'lucide-react';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { useLanguage } from '../../hooks/useLanguage';

interface ZoneItem {
  _id: string;
  code: string;
  name: string;
  city?: string;
  pincodes: string[];
  lat?: number;
  lng?: number;
  radiusKm?: number;
  priority?: number;
  isActive: boolean;
  estimatedDeliveryMins?: number;
}

interface PinItem {
  _id: string;
  pincode: string;
  areaName: string;
  city: string;
  assignedZoneCode?: string;
  isServiceable: boolean;
  location?: { coordinates?: [number, number] };
}

const ZONE_COLORS = ['#2563eb', '#16a34a', '#7c3aed', '#ea580c', '#0891b2', '#db2777'];

export function LocationZoneCoverageMap({
  zones,
  pincodes,
  overlappingPincodes,
  unassignedPincodes,
  onAssignPinToZone,
  onInspectPincode,
}: {
  zones: ZoneItem[];
  pincodes: PinItem[];
  overlappingPincodes: Array<{ pincode: string; zones: Array<{ code: string; name: string; priority: number }> }>;
  unassignedPincodes: PinItem[];
  onAssignPinToZone: (pincode: string, zoneId: string) => void;
  onInspectPincode: (pincode: string) => void;
}) {
  const { isHindi } = useLanguage();
  const [selectedPin, setSelectedPin] = useState<string>('');
  const [targetZoneId, setTargetZoneId] = useState<string>(zones[0]?._id || '');

  const zoneColorMap = useMemo(() => {
    const m = new Map<string, string>();
    zones.forEach((z, idx) => m.set(z.code, ZONE_COLORS[idx % ZONE_COLORS.length]));
    return m;
  }, [zones]);

  const points = useMemo(() => {
    const pinPts = pincodes.map((p) => {
      const lng = p.location?.coordinates?.[0] ?? 77.4126;
      const lat = p.location?.coordinates?.[1] ?? 23.2599;
      return {
        pincode: p.pincode,
        areaName: p.areaName,
        city: p.city,
        lat,
        lng,
        zoneCode: p.assignedZoneCode || zones.find((z) => z.pincodes?.includes(p.pincode))?.code || '',
        isServiceable: p.isServiceable,
      };
    });

    if (!pinPts.length) return { items: [], minLat: 23.15, maxLat: 23.32, minLng: 77.3, maxLng: 77.52 };
    const lats = pinPts.map((x) => x.lat);
    const lngs = pinPts.map((x) => x.lng);
    const minLat = Math.min(...lats) - 0.025;
    const maxLat = Math.max(...lats) + 0.025;
    const minLng = Math.min(...lngs) - 0.025;
    const maxLng = Math.max(...lngs) + 0.025;

    const project = (lat: number, lng: number) => ({
      x: ((lng - minLng) / Math.max(0.001, maxLng - minLng)) * 720 + 40,
      y: (1 - (lat - minLat) / Math.max(0.001, maxLat - minLat)) * 280 + 30,
    });

    return {
      items: pinPts.map((p) => ({ ...p, ...project(p.lat, p.lng) })),
      zoneCircles: zones
        .filter((z) => z.lat && z.lng)
        .map((z) => ({ ...z, ...project(z.lat!, z.lng!) })),
    };
  }, [pincodes, zones]);

  const activePinObj = pincodes.find((p) => p.pincode === selectedPin) || pincodes[0];
  const osmUrl = activePinObj?.location?.coordinates
    ? `https://www.openstreetmap.org/?mlat=${activePinObj.location.coordinates[1]}&mlon=${activePinObj.location.coordinates[0]}#map=13/${activePinObj.location.coordinates[1]}/${activePinObj.location.coordinates[0]}`
    : 'https://www.openstreetmap.org/#map=12/23.2599/77.4126';

  return (
    <Card className="p-4 border border-slate-200/80 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-extrabold text-sm text-slate-900 flex items-center gap-2">
            <Layers className="w-4 h-4 text-blue-600" />
            {isHindi ? 'इंटरैक्टिव डिलीवरी ज़ोन व पिनकोड भू-मानचित्र' : 'Interactive Delivery Zone & PIN Code Coverage Map'}
          </h3>
          <p className="text-[11px] text-slate-500">
            {isHindi
              ? 'ज़ोन सीमाएँ, असाइन पिनकोड, ओवरलैप और अनअसाइन पिनकोड देखें — किसी भी पिन पर क्लिक करके ज़ोन असाइन करें।'
              : 'Inspect zone boundaries, assigned PIN codes, overlaps, and unassigned PINs. Click any PIN node to inspect or reassign.'}
          </p>
        </div>

        <a
          href={osmUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-700 hover:underline px-3 py-1.5 rounded-xl bg-blue-50 border border-blue-200/80"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          {isHindi ? 'OpenStreetMap पर खोलें' : 'OpenStreetMap Live View'}
        </a>
      </div>

      {/* Interactive Geospatial Coordinate Canvas */}
      <div className="relative rounded-2xl border border-slate-200 bg-linear-to-br from-sky-50/70 via-white to-blue-50/50 overflow-hidden">
        <svg viewBox="0 0 800 340" className="w-full h-[300px]">
          <defs>
            <pattern id="gridMap" width="40" height="40" patternUnits="userSpaceOnUse">
              <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#e2e8f0" strokeWidth="0.7" />
            </pattern>
          </defs>
          <rect width="800" height="340" fill="url(#gridMap)" />

          {/* Delivery Zone Boundaries */}
          {(points.zoneCircles || []).map((z) => {
            const col = zoneColorMap.get(z.code) || '#2563eb';
            const r = Math.min(115, Math.max(46, (z.radiusKm || 7) * 7.5));
            return (
              <g key={z._id}>
                <circle
                  cx={z.x}
                  cy={z.y}
                  r={r}
                  fill={col}
                  fillOpacity={z.isActive ? 0.11 : 0.04}
                  stroke={col}
                  strokeWidth={z.isActive ? 2 : 1.2}
                  strokeDasharray={z.isActive ? undefined : '5 4'}
                />
                <text x={z.x} y={Math.max(18, z.y - r + 15)} textAnchor="middle" fill={col} fontSize="11" fontWeight="800">
                  {z.name} ({z.pincodes.length})
                </text>
              </g>
            );
          })}

          {/* PIN Code Markers */}
          {points.items.map((pt) => {
            const col = pt.zoneCode ? zoneColorMap.get(pt.zoneCode) || '#2563eb' : '#f59e0b';
            const isSel = selectedPin === pt.pincode;
            const isOverlap = overlappingPincodes.some((o) => o.pincode === pt.pincode);
            return (
              <g
                key={pt.pincode}
                className="cursor-pointer"
                onClick={() => setSelectedPin(pt.pincode)}
              >
                {isOverlap && (
                  <circle cx={pt.x} cy={pt.y} r={14} fill="none" stroke="#dc2626" strokeWidth={2} strokeDasharray="3 2" />
                )}
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={isSel ? 10 : 7.5}
                  fill={pt.isServiceable ? col : '#94a3b8'}
                  stroke="#ffffff"
                  strokeWidth={2.5}
                />
                <text x={pt.x} y={pt.y + 20} textAnchor="middle" fill="#0f172a" fontSize="10.5" fontWeight="800">
                  {pt.pincode}
                </text>
                <text x={pt.x} y={pt.y + 31} textAnchor="middle" fill="#64748b" fontSize="9">
                  {pt.areaName.slice(0, 18)}
                </text>
              </g>
            );
          })}
        </svg>

        {/* Legend Strip */}
        <div className="px-4 py-2.5 bg-white/90 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-3">
            {zones.map((z) => (
              <span key={z._id} className="inline-flex items-center gap-1.5 font-bold text-slate-700">
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: zoneColorMap.get(z.code) }} />
                {z.name} ({z.pincodes.length})
              </span>
            ))}
            <span className="inline-flex items-center gap-1.5 font-bold text-amber-700">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
              {isHindi ? `बिना ज़ोन पिनकोड (${unassignedPincodes.length})` : `Unassigned PINs (${unassignedPincodes.length})`}
            </span>
          </div>
          {overlappingPincodes.length > 0 && (
            <span className="inline-flex items-center gap-1 text-rose-700 font-bold">
              <ShieldAlert className="w-3.5 h-3.5" />
              {isHindi ? `${overlappingPincodes.length} ओवरलैपिंग पिनकोड (प्राथमिकता लागू)` : `${overlappingPincodes.length} Overlapping PINs (Priority Active)`}
            </span>
          )}
        </div>
      </div>

      {/* Selected PIN Reassignment Bar + Overlap / Unassigned Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
        <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
          <div className="font-bold text-slate-800 flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-blue-600" />
            {selectedPin
              ? `${isHindi ? 'चयनित पिनकोड:' : 'Selected PIN:'} ${selectedPin}`
              : isHindi
              ? 'त्वरित ज़ोन असाइनमेंट (ऊपर पिन चुनें)'
              : 'Quick Zone Reassignment (Select PIN above)'}
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              value={selectedPin || pincodes[0]?.pincode || ''}
              onChange={(e) => setSelectedPin(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold"
            >
              {pincodes.map((p) => (
                <option key={p._id} value={p.pincode}>{p.pincode} — {p.areaName}</option>
              ))}
            </select>
            <select
              value={targetZoneId || zones[0]?._id || ''}
              onChange={(e) => setTargetZoneId(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold"
            >
              {zones.map((z) => (
                <option key={z._id} value={z._id}>{z.name} ({z.code})</option>
              ))}
            </select>
            <Button
              size="sm"
              disabled={!(selectedPin || pincodes[0]?.pincode) || !(targetZoneId || zones[0]?._id)}
              onClick={() => onAssignPinToZone(selectedPin || pincodes[0]?.pincode || '', targetZoneId || zones[0]?._id || '')}
            >
              {isHindi ? 'ज़ोन में असाइन करें' : 'Assign to Zone'}
            </Button>
            {(selectedPin || pincodes[0]?.pincode) && (
              <Button size="sm" variant="outline" onClick={() => onInspectPincode(selectedPin || pincodes[0].pincode)}>
                {isHindi ? 'पिन विवरण खोलें' : 'Open PIN Detail'}
              </Button>
            )}
          </div>
        </div>

        <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
          <div className="font-bold text-slate-800">
            {isHindi ? 'ज़ोन ओवरलैप व अनअसाइन पिनकोड स्थिति' : 'Zone Overlaps & Unassigned PIN Diagnostics'}
          </div>
          {overlappingPincodes.length === 0 && unassignedPincodes.length === 0 ? (
            <Badge tone="green">{isHindi ? 'सभी पिनकोड प्राथमिक ज़ोन से साफ़ जुड़े हैं' : 'All PIN codes cleanly assigned with zero conflicts'}</Badge>
          ) : (
            <div className="space-y-1">
              {overlappingPincodes.map((o) => (
                <div key={o.pincode} className="text-[11px] text-rose-700 font-semibold">
                  PIN {o.pincode} overlap → Priority #1: {o.zones[0]?.name} ({o.zones.map((z) => z.code).join(', ')})
                </div>
              ))}
              {unassignedPincodes.length > 0 && (
                <div className="text-[11px] text-amber-800 font-semibold">
                  Unassigned PINs: {unassignedPincodes.map((u) => u.pincode).join(', ')}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
