import { useQuery } from '@tanstack/react-query';
import { listDepartments } from '@/features/departments/api/departments';
import { Checkbox } from '@/components/ui/checkbox';

/** The department as it is now, with its head. Nothing until it has loaded. */
export function useDepartment(id: number) {
  const departments = useQuery({
    queryKey: ['departments'],
    queryFn: listDepartments,
  });
  return departments.data?.find((department) => department.id === id);
}

/** For a request from the HOD link: whether approving makes them HOD. */
export function HodChoice({
  name,
  employeeCode,
  department,
  checked,
  disabled,
  onChange,
}: {
  name: string;
  /** Set when they are already in the staff list. */
  employeeCode?: string;
  department: ReturnType<typeof useDepartment>;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const head = department?.hod;
  const replaced = head && head.employeeCode !== employeeCode ? head : null;
  return (
    <div className="flex flex-col gap-3 rounded-xl border p-4 text-sm">
      <label
        htmlFor="request-as-hod"
        className="flex min-h-11 items-center gap-3 font-semibold"
      >
        <Checkbox
          id="request-as-hod"
          checked={checked}
          disabled={disabled}
          aria-describedby="request-as-hod-hint"
          onCheckedChange={(value) => onChange(value === true)}
        />
        Make {name} HOD{department && ` of ${department.name}`}
      </label>
      {/* One description, so a screen reader hears the warning with the box. */}
      <div id="request-as-hod-hint" className="flex flex-col gap-3">
        <p className="text-muted-foreground">
          {checked
            ? 'They used the HOD link. They get HOD access and become head of the department.'
            : 'They get an ordinary staff login.'}
        </p>
        {checked && replaced && (
          <p className="font-medium text-destructive">
            {replaced.name} is head of this department now. Approving replaces
            them.
            {replaced.hasHodAccess &&
              ' Their login keeps its present access until you change its role in their profile.'}
          </p>
        )}
      </div>
    </div>
  );
}
