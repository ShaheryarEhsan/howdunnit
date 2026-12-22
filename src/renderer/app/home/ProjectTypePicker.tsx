import React from 'react';
import { PROJECT_TYPES, profileOf } from '../../../shared/project-profiles';
import type { ProjectType } from '../../../shared/types';

/** The four project types. Codebase is the default. */
export function ProjectTypePicker({
  value,
  onChange,
  disabled = false,
}: {
  value: ProjectType;
  onChange: (type: ProjectType) => void;
  disabled?: boolean;
}): React.JSX.Element {
  return (
    <fieldset className="project-type" disabled={disabled}>
      <legend className="hd-label">Project type</legend>
      {PROJECT_TYPES.map((type) => {
        const profile = profileOf(type);
        return (
          <label
            key={type}
            className={`project-type__option${value === type ? ' project-type__option--selected' : ''}`}
          >
            <input
              className="hd-focus"
              type="radio"
              name="project-type"
              value={type}
              checked={value === type}
              onChange={() => onChange(type)}
            />
            <span className="project-type__label">{profile.label}</span>
            <span className="project-type__desc hd-muted body-s">{profile.description}</span>
          </label>
        );
      })}
    </fieldset>
  );
}
