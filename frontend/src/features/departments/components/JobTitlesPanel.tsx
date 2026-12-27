import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, Pencil, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { SectionHeader } from '@/components/shared/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError } from '@/services/api';
import {
  createDesignation,
  listDesignations,
  updateDesignation,
  type Designation,
} from '../api/departments';

const CATEGORIES = { TEACHING: 'Teaching', NON_TEACHING: 'Non-teaching' };
const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

function JobTitleDialog({
  title,
  onClose,
}: {
  /** The title being edited; a new one when left out. */
  title?: Designation;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(title?.name ?? '');
  const [category, setCategory] = useState<Designation['category'] | ''>(
    title?.category ?? '',
  );
  const [level, setLevel] = useState(title ? String(title.level) : '');
  const [missing, setMissing] = useState(false);
  const incomplete = name.trim().length < 2 || !category || !level;

  const save = useMutation({
    mutationFn: () => {
      const input = {
        name: name.trim(),
        category: category as Designation['category'],
        level: Number(level),
      };
      return title
        ? updateDesignation(title.id, input)
        : createDesignation(input);
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['designations'] });
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
      toast.success(`${title ? 'Saved' : 'Added'} ${saved.name}.`);
      onClose();
    },
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="sm:max-w-md"
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>
            {title ? 'Edit job title' : 'Add job title'}
          </DialogTitle>
          <DialogDescription>
            {title
              ? 'A new name shows everywhere, including on past records.'
              : 'You can then choose it for staff and use it in bulk import.'}
          </DialogDescription>
        </DialogHeader>
        <form
          id="job-title"
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (incomplete) setMissing(true);
            else save.mutate();
          }}
        >
          <Field data-invalid={missing && name.trim().length < 2}>
            <FieldLabel htmlFor="job-title-name">Name</FieldLabel>
            <Input
              id="job-title-name"
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field data-invalid={missing && !category}>
            <FieldLabel htmlFor="job-title-category">Type</FieldLabel>
            <Select
              value={category}
              onValueChange={(value) =>
                setCategory(value as Designation['category'])
              }
            >
              <SelectTrigger
                id="job-title-category"
                aria-describedby="job-title-category-help"
              >
                <SelectValue placeholder="Choose" />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(CATEGORIES).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription id="job-title-category-help">
              Leave rules depend on this. It can’t change once the title is in
              use.
            </FieldDescription>
          </Field>
          <Field data-invalid={missing && !level}>
            <FieldLabel htmlFor="job-title-level">Level</FieldLabel>
            <Select value={level} onValueChange={setLevel}>
              <SelectTrigger
                id="job-title-level"
                aria-describedby="job-title-level-help"
              >
                <SelectValue placeholder="Choose" />
              </SelectTrigger>
              <SelectContent>
                {LEVELS.map((value) => (
                  <SelectItem key={value} value={String(value)}>
                    {value}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription id="job-title-level-help">
              1 is the most senior. Lists show senior titles first.
            </FieldDescription>
          </Field>
          {missing && incomplete && (
            <FieldError>Enter a name and choose a type and level.</FieldError>
          )}
          {save.isError && (
            <FieldError>
              {save.error instanceof ApiError
                ? save.error.message
                : 'Something went wrong. Try again.'}
            </FieldError>
          )}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="job-title" disabled={save.isPending}>
            {save.isPending && <LoaderCircle className="animate-spin" />}
            {title ? 'Save' : 'Add job title'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Add and rename the job titles staff can hold. */
export function JobTitlesPanel() {
  const [editing, setEditing] = useState<Designation | 'new' | null>(null);
  const titles = useQuery({
    queryKey: ['designations'],
    queryFn: listDesignations,
  });

  return (
    <section className="mt-8 flex flex-col gap-3">
      <SectionHeader
        title="Job titles"
        description="The titles staff can hold. Teaching and non-teaching staff follow different leave rules."
        action={
          <Button type="button" onClick={() => setEditing('new')}>
            <Plus />
            Add job title
          </Button>
        }
      />
      {titles.isPending ? (
        <Skeleton className="h-40 w-full rounded-lg" />
      ) : titles.isError ? (
        <Card className="p-4 text-sm">
          <p role="alert">Couldn’t load job titles. {titles.error.message}</p>
          <Button
            type="button"
            variant="outline"
            className="w-fit"
            onClick={() => void titles.refetch()}
          >
            Try again
          </Button>
        </Card>
      ) : titles.data.length === 0 ? (
        <Card className="p-4 text-sm text-muted-foreground">
          No job titles yet.
        </Card>
      ) : (
        <Card className="overflow-hidden py-0">
          <ul className="divide-y">
            {titles.data.map((title) => (
              <li
                key={title.id}
                className="flex items-center justify-between gap-3 px-4 py-2 text-sm"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-foreground">
                    {title.name}
                  </span>
                  <Badge variant="outline">{CATEGORIES[title.category]}</Badge>
                  <span className="text-xs text-muted-foreground">
                    Level {title.level}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  aria-label={`Edit ${title.name}`}
                  onClick={() => setEditing(title)}
                >
                  <Pencil />
                  Edit
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {editing && (
        <JobTitleDialog
          title={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}
