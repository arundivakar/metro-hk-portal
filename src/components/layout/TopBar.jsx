import React from 'react';
import { MapPin, RefreshCw, Menu } from 'lucide-react';
import { useAuthStore } from '../../store/authStore';
import { useStationStore } from '../../store/stationStore';
import { ROLES, ALS_GROUPS } from '../../lib/constants';

/**
 * TopBar — menu button, working station or ALS group, and the signed-in user.
 */
export default function TopBar({ onChangeStation, onMenuClick }) {
  const { role, profile } = useAuthStore();
  const { selectedStation, alsGroupFilter, setAlsGroupFilter } = useStationStore();

  const showStation = role !== ROLES.ALS && selectedStation;

  const userName = profile?.full_name ?? profile?.employee_id ?? 'User';

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button className="topbar-menu-btn" onClick={onMenuClick} aria-label="Toggle menu">
          <Menu size={20} />
        </button>
        <span className="topbar-org">Kochi Metro Rail Limited</span>
      </div>

      <div className="topbar-right">
        {/* Station chip — HKS/SC */}
        {showStation && (
          <div className="topbar-station-chip">
            <MapPin size={11} />
            <span style={{ fontWeight: 700 }}>{selectedStation.code}</span>
            <span className="station-name-text" style={{ color: 'var(--color-primary-500)', fontWeight: 400 }}>
              {selectedStation.name}
            </span>
            {onChangeStation && (
              <button
                className="topbar-change-btn"
                onClick={onChangeStation}
                title="Change working station"
              >
                <RefreshCw size={10} style={{ display: 'inline', marginRight: 2 }} />
                Change
              </button>
            )}
          </div>
        )}

        {/* ALS Group Dropdown */}
        {role === ROLES.ALS && (
          <div
            className="topbar-station-chip"
            style={{
              color: 'var(--color-primary-700)',
              borderColor: 'var(--color-primary-200)',
              background: 'var(--color-primary-50)',
            }}
          >
            <MapPin size={11} />
            <select
              value={alsGroupFilter}
              onChange={(e) => setAlsGroupFilter(e.target.value)}
              style={{
                border: 'none',
                background: 'transparent',
                color: 'inherit',
                fontWeight: 600,
                fontSize: 'var(--font-size-xs)',
                outline: 'none',
                cursor: 'pointer',
                maxWidth: '110px',
                fontFamily: 'var(--font-family)',
              }}
              aria-label="Select ALS group"
            >
              {Object.keys(ALS_GROUPS).map((group) => (
                <option key={group} value={group} style={{ color: '#000' }}>
                  {group}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="topbar-user">
          <span className="topbar-avatar">{(userName[0] ?? '?').toUpperCase()}</span>
          <span className="topbar-user-text">
            <span className="topbar-user-name">{userName}</span>
            <span className="topbar-user-role">{role}</span>
          </span>
        </div>
      </div>
    </header>
  );
}
