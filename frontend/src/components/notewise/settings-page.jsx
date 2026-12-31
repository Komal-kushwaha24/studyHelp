import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertCircle, AlertTriangle, Eye, EyeOff, LogOut, Trash2 } from 'lucide-react'
import {
  clearInMemoryWorkspaceCache,
  clearWorkspaceStorageForUser,
  useAppState,
} from './app-state'
import { useAuth } from './auth-context'
import { Modal, PageHeader } from './shared'

export function SettingsPage() {
  const navigate = useNavigate()
  const { profile, updateProfile } = useAppState()
  const { user, status, logout, deleteAccount, updateProfileName } = useAuth()
  const isAuthenticated = status === 'authenticated'
  const [name, setName] = useState(user?.name || profile.name || '')
  const [email, setEmail] = useState(user?.email || profile.email || '')
  const [saved, setSaved] = useState('')
  const [saveError, setSaveError] = useState('')
  const [saving, setSaving] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deletePassword, setDeletePassword] = useState('')
  const [showDeletePassword, setShowDeletePassword] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [deleting, setDeleting] = useState(false)

  function openDeleteModal() {
    setDeletePassword('')
    setShowDeletePassword(false)
    setDeleteError('')
    setDeleteOpen(true)
  }

  const closeDeleteModal = useCallback(() => {
    setDeleteOpen(false)
  }, [])

  async function handleDeleteAccountSubmit(e) {
    e.preventDefault()
    if (!deletePassword || deleting) return

    setDeleting(true)
    setDeleteError('')
    const targetUserId = user?.id ?? null

    try {
      await deleteAccount({ password: deletePassword })
      clearWorkspaceStorageForUser(targetUserId)
      navigate('/login', {
        replace: true,
        state: {
          notice: 'Your StudyHelp account and all associated data have been permanently deleted.',
        },
      })
    } catch (err) {
      setDeleteError(err?.message || 'Unable to delete account. Please try again.')
      setDeleting(false)
    }
  }

  return (
    <div className="reveal stack" style={{ gap: 20, maxWidth: 680 }}>
      <PageHeader
        title="Profile Settings"
        description="Manage your StudyHelp display details and active account session."
      />

      <div className="card panel stack" style={{ gap: 14 }}>
        <h2 className="section-title">Profile</h2>
        <p className="tiny muted">
          Display name updates are currently stored in this browser only. Account email is tied to
          your authenticated profile.
        </p>
        <form
          className="stack"
          style={{ gap: 12 }}
          onSubmit={async (e) => {
            e.preventDefault()
            if (saving) return
            const trimmedName = name.trim()
            if (!trimmedName) {
              setSaved('')
              setSaveError('Display name cannot be empty.')
              return
            }

            setSaved('')
            setSaveError('')
            setSaving(true)
            try {
              if (isAuthenticated) {
                const updatedUser = await updateProfileName({ name: trimmedName })
                const persistedName = updatedUser?.name || trimmedName
                setName(persistedName)
                updateProfile({
                  name: persistedName,
                  email: updatedUser?.email || user?.email || email,
                })
                setSaved('Profile updated.')
              } else {
                updateProfile({ name: trimmedName, email })
                setSaved('Profile saved locally.')
              }
            } catch (err) {
              setSaveError(err?.message || 'Unable to update profile. Please try again.')
            } finally {
              setSaving(false)
            }
          }}
        >
          <label className="label">
            Display name
            <input
              className="field"
              value={name}
              maxLength={100}
              onChange={(e) => {
                setName(e.target.value)
                if (saved) setSaved('')
                if (saveError) setSaveError('')
              }}
            />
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
          {saveError && (
            <div className="inline-alert inline-alert--error" role="alert">
              <AlertCircle size={15} />
              <span>{saveError}</span>
            </div>
          )}
          {saved && (
            <span className="pill green" role="status">
              {saved}
            </span>
          )}
          <div>
            <button type="submit" className="button small-button" disabled={saving}>
              {saving ? 'Saving...' : 'Save changes'}
            </button>
          </div>
        </form>
      </div>

      {isAuthenticated && (
        <>
          <div className="card panel between" style={{ flexWrap: 'wrap', gap: 12 }}>
            <div>
              <strong className="small">Session</strong>
              <p className="tiny muted">Sign out of your active StudyHelp account.</p>
            </div>
            <button
              type="button"
              className="button secondary small-button"
              onClick={async () => {
                const currentUserId = user?.id
                await logout()
                clearInMemoryWorkspaceCache(currentUserId)
                navigate('/', { replace: true })
              }}
            >
              <LogOut size={14} /> Sign out
            </button>
          </div>

          <div
            className="card panel between"
            style={{
              flexWrap: 'wrap',
              gap: 12,
              borderColor: 'color-mix(in srgb, var(--red) 35%, transparent)',
            }}
          >
            <div className="stack" style={{ gap: 4, maxWidth: 440 }}>
              <strong className="small" style={{ color: 'var(--red)' }}>
                Delete Account
              </strong>
              <p className="tiny muted">
                Permanently remove your account, uploaded PDFs, study sessions, and saved data.
              </p>
            </div>
            <button
              type="button"
              className="button secondary small-button"
              style={{
                color: 'var(--red)',
                borderColor: 'color-mix(in srgb, var(--red) 40%, transparent)',
              }}
              onClick={openDeleteModal}
            >
              <Trash2 size={14} /> Delete Account
            </button>
          </div>
        </>
      )}

      {deleteOpen && (
        <Modal
          title="Delete your account permanently?"
          description="This action will permanently delete your StudyHelp account, uploaded PDFs, study sessions, generated notes and associated personal data. This action cannot be undone."
          onClose={deleting ? undefined : closeDeleteModal}
        >
          <form className="stack" style={{ gap: 14 }} onSubmit={handleDeleteAccountSubmit}>
            <div className="inline-alert inline-alert--error" role="alert">
              <AlertTriangle size={16} style={{ flexShrink: 0 }} />
              <span>
                Permanent action: all uploaded PDFs, study sessions, notes, and account sessions
                will be erased immediately and cannot be recovered.
              </span>
            </div>

            <div className="label">
              <label htmlFor="delete-account-password">Current password</label>
              <div className="row" style={{ position: 'relative' }}>
                <input
                  id="delete-account-password"
                  className="field"
                  type={showDeletePassword ? 'text' : 'password'}
                  placeholder="Enter your current password to confirm"
                  autoComplete="current-password"
                  value={deletePassword}
                  disabled={deleting}
                  onChange={(e) => {
                    setDeletePassword(e.target.value)
                    if (deleteError) setDeleteError('')
                  }}
                  style={{ paddingRight: 42 }}
                  autoFocus
                  required
                />
                <button
                  type="button"
                  aria-label={showDeletePassword ? 'Hide password' : 'Show password'}
                  disabled={deleting}
                  onClick={() => setShowDeletePassword((prev) => !prev)}
                  style={{
                    position: 'absolute',
                    right: 10,
                    background: 'none',
                    border: 0,
                    cursor: 'pointer',
                    color: 'var(--muted)',
                  }}
                >
                  {showDeletePassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            {deleteError && (
              <div className="inline-alert inline-alert--error" role="alert">
                <AlertCircle size={15} style={{ flexShrink: 0 }} />
                <span>{deleteError}</span>
              </div>
            )}

            <div className="between" style={{ gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="button secondary"
                disabled={deleting}
                onClick={() => setDeleteOpen(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="button"
                disabled={!deletePassword || deleting}
                style={{
                  background: '#dc2626',
                  borderColor: '#dc2626',
                  color: '#ffffff',
                }}
              >
                <Trash2 size={14} /> {deleting ? 'Deleting account...' : 'Delete Account'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
