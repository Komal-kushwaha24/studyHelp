import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LogOut, Moon, Sun } from 'lucide-react'
import { useAppState } from './app-state'
import { useAuth } from './auth-context'
import { PageHeader } from './shared'

export function SettingsPage() {
  const navigate = useNavigate()
  const { profile, updateProfile, theme, setTheme } = useAppState()
  const { user, status, logout } = useAuth()
  const isAuthenticated = status === 'authenticated'
  const [name, setName] = useState(user?.name || profile.name || '')
  const [email, setEmail] = useState(user?.email || profile.email || '')
  const [saved, setSaved] = useState('')

  return (
    <div className="reveal stack" style={{ gap: 20, maxWidth: 680 }}>
      <PageHeader
        title="Settings"
        description="Manage your workspace profile and theme preference."
      />

      <div className="card panel stack" style={{ gap: 14 }}>
        <h2 className="section-title">Profile</h2>
        <form
          className="stack"
          style={{ gap: 12 }}
          onSubmit={(e) => {
            e.preventDefault()
            updateProfile({ name, email })
            setSaved('Profile saved locally.')
          }}
        >
          <label className="label">
            Display name
            <input className="field" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="label">
            Email
            <input
              className="field"
              type="email"
              value={email}
              disabled={isAuthenticated}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          {saved && <span className="pill green" role="status">{saved}</span>}
          <div>
            <button type="submit" className="button small-button">Save changes</button>
          </div>
        </form>
      </div>

      <div className="card panel between" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <strong className="small">Appearance</strong>
          <p className="tiny muted">Switch between StudyHelp light and dark themes.</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button
            type="button"
            className={`button small-button ${theme === 'light' ? '' : 'secondary'}`}
            onClick={() => setTheme('light')}
          >
            <Sun size={14} /> Light
          </button>
          <button
            type="button"
            className={`button small-button ${theme === 'dark' ? '' : 'secondary'}`}
            onClick={() => setTheme('dark')}
          >
            <Moon size={14} /> Dark
          </button>
        </div>
      </div>

      {isAuthenticated && (
        <div className="card panel between" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div>
            <strong className="small">Session</strong>
            <p className="tiny muted">Sign out of your active StudyHelp account.</p>
          </div>
          <button
            type="button"
            className="button secondary small-button"
            onClick={async () => {
              await logout()
              navigate('/login', { replace: true })
            }}
          >
            <LogOut size={14} /> Sign out
          </button>
        </div>
      )}
    </div>
  )
}
