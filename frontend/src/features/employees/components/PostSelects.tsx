import type { Ref } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  listDepartments,
  listDesignations,
} from '@/features/departments/api/departments';
import { EMPLOYMENT_TYPES } from '../api/employees';

interface PostSelectProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  ref?: Ref<HTMLButtonElement>;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}

const placeholder = (
  query: { isPending: boolean; isError: boolean },
  text: string,
) =>
  query.isPending ? 'Loading…' : query.isError ? 'Could not load these' : text;

export function DepartmentSelect({
  value,
  onChange,
  ...trigger
}: PostSelectProps) {
  const departments = useQuery({
    queryKey: ['departments'],
    queryFn: listDepartments,
  });
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger {...trigger}>
        <SelectValue
          placeholder={placeholder(departments, 'Choose a department')}
        />
      </SelectTrigger>
      <SelectContent>
        {departments.data?.map((department) => (
          <SelectItem key={department.id} value={String(department.id)}>
            {department.name} ({department.code})
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function DesignationSelect({
  value,
  onChange,
  ...trigger
}: PostSelectProps) {
  const designations = useQuery({
    queryKey: ['designations'],
    queryFn: listDesignations,
  });
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger {...trigger}>
        <SelectValue placeholder={placeholder(designations, 'Choose')} />
      </SelectTrigger>
      <SelectContent>
        {(['TEACHING', 'NON_TEACHING'] as const).map((category) => (
          <SelectGroup key={category}>
            <SelectLabel>
              {category === 'TEACHING' ? 'Teaching' : 'Non-teaching'}
            </SelectLabel>
            {designations.data
              ?.filter((designation) => designation.category === category)
              .map((designation) => (
                <SelectItem key={designation.id} value={String(designation.id)}>
                  {designation.name}
                </SelectItem>
              ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}

export function EmploymentTypeSelect({
  value,
  onChange,
  ...trigger
}: PostSelectProps) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger {...trigger}>
        <SelectValue placeholder="Choose" />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(EMPLOYMENT_TYPES).map(([type, label]) => (
          <SelectItem key={type} value={type}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
