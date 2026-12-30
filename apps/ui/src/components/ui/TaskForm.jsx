        <select value={draft.agentProfileId} onChange={e => setDraft({ ...draft, agentProfileId: e.target.value })}>
          {profiles.map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
        </select>