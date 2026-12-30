import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck, CheckCircle2, AlertTriangle } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { Button, Card } from '../../components/ui/Primitives';

export function StaffInvitationActivatePage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [token, setToken] = useState(params.get('token') || '');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const [errMsg, setErrMsg] = useState('');

  const lookup = useQuery({
    queryKey: ['staff-invite-lookup', token],
    queryFn: async () => (await api.get(`/retailer/staff-invitations/${encodeURIComponent(token)}`)).data.data,
    enabled: token.trim().length >= 10,
    retry: false,
  });

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setErrMsg('');
      await api.post('/retailer/staff-invitations/accept', {
        token: token.trim(),
        password,
        ...(fullName.trim() ? { fullName: fullName.trim() } : {}),
      });
      setDone(true);
    } catch (err) {
      setErrMsg(getApiError(err));
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <Card className="w-full max-w-md p-6 space-y-4">
        <div className="flex items-center gap-2 text-blue-700 font-black">
          <ShieldCheck className="w-5 h-5" />
          <span>RashanHub Retailer Staff Activation</span>
        </div>

        {done ? (
          <div className="space-y-3 text-sm">
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4" />
              <span>Your staff account is active. You can now sign in with your mobile number and password.</span>
            </div>
            <Button className="w-full" onClick={() => navigate('/login')}>Go to Retailer Sign In</Button>
          </div>
        ) : (
          <form onSubmit={handleActivate} className="space-y-3 text-xs">
            <input
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Paste Staff Invitation Token"
              className="w-full border rounded-lg px-3 py-2 font-mono"
              required
            />
            {lookup.data && (
              <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-blue-950 space-y-1">
                <p className="font-bold">Store: {lookup.data.shop?.name}</p>
                <p>Role: {lookup.data.roleName} • {lookup.data.mobileMasked}</p>
              </div>
            )}
            {lookup.isError && (
              <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{getApiError(lookup.error)}</span>
              </div>
            )}
            <input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Confirm Full Name (optional)"
              className="w-full border rounded-lg px-3 py-2"
            />
            <input
              type="password"
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Create Login Password (min 6 chars) *"
              className="w-full border rounded-lg px-3 py-2"
              required
            />
            {errMsg && <p className="text-rose-600 font-semibold">{errMsg}</p>}
            <Button type="submit" className="w-full">Activate Staff Account</Button>
          </form>
        )}
      </Card>
    </div>
  );
}
