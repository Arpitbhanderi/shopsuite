import { useEffect, useState } from 'react';
import api from '../services/api';
import { useAccess, type Staff } from '../services/access';
import { Field, Modal, errorText } from './ShopUI';
export default function StaffDevices() {
  const { staff, required } = useAccess();
  const [list, setList] = useState<Staff[]>([]),
    [devices, setDevices] = useState<any>(null),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false);
  const [reset, setReset] = useState<Staff | null>(null),
    [newPassword, setNewPassword] = useState('');
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'cashier' });
  async function load() {
    const [users, connections] = await Promise.all([api.get('/access/staff'), api.get('/devices')]);
    setList(users.data);
    setDevices(connections.data);
  }
  useEffect(() => {
    if (staff?.role === 'owner' && required) load().catch((e) => setNotice(errorText(e)));
  }, [staff?.id, required]);
  if (staff?.role !== 'owner' || !required) return null;
  async function update(user: Staff, data: any) {
    setBusy(true);
    try {
      await api.put('/access/staff/' + user.id, data);
      await load();
      setNotice('Staff access updated. Previous device sessions were revoked.');
      return true;
    } catch (e) {
      setNotice(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <section className="shop-card p-6">
        <h2>Staff accounts</h2>
        <p className="text-sm text-slate-500 my-3">
          The primary owner manages access. Managers handle shop operations; cashiers bill and collect payments;
          technicians handle repairs. Staff changes revoke their existing sessions.
        </p>
        {notice && (
          <p role="status" className="my-3 text-blue-700">
            {notice}
          </p>
        )}
        <div className="shop-table-wrap">
          <table className="shop-table">
            <thead>
              <tr>
                <th>Staff</th>
                <th>Role</th>
                <th>Access</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {list.map((user) => (
                <tr key={user.id}>
                  <td>
                    <strong>{user.name}</strong>
                    <small>{user.email}</small>
                  </td>
                  <td>
                    {user.role === 'owner' ? (
                      'Primary owner'
                    ) : (
                      <select
                        aria-label={'Role for ' + user.name}
                        value={user.role}
                        disabled={busy}
                        onChange={(e) => void update(user, { role: e.target.value })}
                      >
                        <option value="manager">Manager</option>
                        <option value="cashier">Cashier</option>
                        <option value="technician">Technician</option>
                      </select>
                    )}
                  </td>
                  <td>{user.active ? 'Active' : 'Disabled'}</td>
                  <td>
                    {user.role !== 'owner' && (
                      <div className="shop-actions">
                        <button disabled={busy} onClick={() => void update(user, { active: !user.active })}>
                          {user.active ? 'Disable & sign out' : 'Enable'}
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => {
                            setReset(user);
                            setNewPassword('');
                          }}
                        >
                          Reset password
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <form
          className="mt-5"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await api.post('/access/staff', form);
              setForm({ name: '', email: '', password: '', role: 'cashier' });
              await load();
              setNotice('Staff account created. They can sign in on their paired phone.');
            } catch (e) {
              setNotice(errorText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="shop-form-grid">
            {[
              ['name', 'Full name'],
              ['email', 'Staff email'],
              ['password', 'Initial password'],
            ].map(([key, label]) => (
              <Field key={key} label={label}>
                <input
                  required
                  type={key === 'password' ? 'password' : key === 'email' ? 'email' : 'text'}
                  minLength={key === 'password' ? 10 : undefined}
                  autoComplete={key === 'password' ? 'new-password' : 'off'}
                  value={(form as any)[key]}
                  onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                />
              </Field>
            ))}
            <Field label="Role">
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                <option value="cashier">Cashier</option>
                <option value="technician">Technician</option>
                <option value="manager">Manager</option>
              </select>
            </Field>
          </div>
          <button className="shop-primary" disabled={busy}>
            Add staff member
          </button>
        </form>
      </section>
      <section className="shop-card p-6">
        <h2>Connect Android phones</h2>
        {devices?.mode !== 'hosted' && (
          <>
            <p className="text-sm text-slate-500 my-3">
              In Windows network settings, mark your trusted shop Wi-Fi as Private. This app only allows phone
              connections from the local subnet on Private networks.
            </p>
            {(window as any).ShopSuiteDesktop && (
              <button
                className="shop-secondary"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await (window as any).ShopSuiteDesktop.enablePhoneAccess();
                    setNotice('Phone access enabled on Private networks. Pair your Android app below.');
                  } catch {
                    setNotice('Windows did not enable access. Approve its administrator prompt and try again.');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Enable phone access (Windows approval)
              </button>
            )}
            <p className="text-sm text-slate-500 my-3">
              Keep this computer and ShopSuite open. Connect the phone to the same shop Wi-Fi, install the APK, then
              scan a pairing QR with the phone camera or paste its pairing code in the app. Each staff member signs in
              with their own account.
            </p>
          </>
        )}
        {devices?.mode === 'hosted' && (
          <p className="text-sm text-slate-500 my-3">
            Your shop is hosted online. The PC can be switched off. Connect the phone using this QR or website address,
            then sign in. Internet is needed for shop data; connect to the printer Wi-Fi when printing.
          </p>
        )}
        {devices?.addresses?.map((connection: any) => (
          <div key={connection.url} className="device-pair">
            {connection.qr && <img src={connection.qr} alt={'Pair Android with ' + connection.url} />}
            <div>
              <strong>{connection.url}</strong>
              {devices?.mode !== 'hosted' && (
                <p className="text-sm text-slate-500 my-2">
                  If more than one address is shown, choose the one belonging to your shop Wi-Fi.
                </p>
              )}
              <button
                className="shop-secondary"
                onClick={() => {
                  navigator.clipboard
                    .writeText(connection.code)
                    .then(() => setNotice('Pairing code copied. Paste it into the Android app.'))
                    .catch(() => setNotice('Select and copy the pairing code below.'));
                }}
              >
                Copy pairing code
              </button>
              <details className="my-3">
                <summary>Show pairing code</summary>
                <textarea readOnly value={connection.code} aria-label="Android pairing code" />
              </details>
            </div>
          </div>
        ))}
        {devices && !devices.addresses.length && (
          <p>No shop Wi-Fi address found. Connect this computer to your network first.</p>
        )}
        <p className="text-sm text-slate-500 mt-4">
          Printing uses Android’s system printer picker. Enable the default print service or your printer manufacturer’s
          service, then select the network printer and A4 or A5. The app waits for the document layout before printing.
        </p>
      </section>
      {reset && (
        <Modal title={'Reset password for ' + reset.name} onClose={() => setReset(null)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                await update(reset, {
                  password: newPassword || (import.meta.env.VITE_FIREBASE_ONLY === '1' ? 'send-reset-email' : ''),
                })
              ) {
                setNewPassword('');
                setReset(null);
              }
            }}
          >
            {import.meta.env.VITE_FIREBASE_ONLY === '1' ? (
              <p>
                A password reset email will be sent to <strong>{reset.email}</strong>. Existing app sessions will be
                signed out.
              </p>
            ) : (
              <Field
                label="New password"
                hint="For Firebase mode, a password reset email is sent to the staff email; existing sessions are revoked."
              >
                <input
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={10}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </Field>
            )}{' '}
            <footer className="shop-modal-footer">
              <button type="button" className="shop-secondary" onClick={() => setReset(null)}>
                Cancel
              </button>
              <button className="shop-primary" disabled={busy}>
                {import.meta.env.VITE_FIREBASE_ONLY === '1'
                  ? 'Send reset email & sign out devices'
                  : 'Reset password & sign out devices'}
              </button>
            </footer>
          </form>
        </Modal>
      )}
    </>
  );
}
