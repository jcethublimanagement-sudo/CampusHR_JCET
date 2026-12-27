import { Check, Circle } from 'lucide-react';
import { cn } from 'cn';
import {
  passwordRequirements,
  passwordProblem,
} from '@campushr/password-policy';

export function PasswordRequirements({
  password,
  id,
}: {
  password: string;
  id: string;
}) {
  // The upper limit matters only to someone who goes past it.
  const rules = passwordRequirements(password).filter(
    (rule) => rule.id !== 'bytes' || !rule.met,
  );
  return (
    <div id={id} className="space-y-2">
      <p aria-live="polite" className="text-sm text-foreground">
        {password.length > 0 && password.length < 12
          ? `Add ${12 - password.length} more ${password.length === 11 ? 'character' : 'characters'} to reach 12.`
          : password.length === 0
            ? 'Your password needs all of the following.'
            : passwordProblem(password) || 'All password requirements met.'}
      </p>
      <ul
        aria-label="Password requirements"
        className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2"
      >
        {rules.map((rule) => {
          const StatusIcon = rule.met ? Check : Circle;
          return (
            <li
              key={rule.id}
              className={cn(
                'flex items-center gap-2',
                rule.met ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              <StatusIcon
                className={cn(
                  'shrink-0',
                  rule.met ? 'size-4 text-positive-ink' : 'mx-1 size-2',
                )}
                aria-hidden="true"
              />
              <span>
                <span className="sr-only">
                  {rule.met ? 'Met: ' : 'Needed: '}
                </span>
                {rule.label}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
