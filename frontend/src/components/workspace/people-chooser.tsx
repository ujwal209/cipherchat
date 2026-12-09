import { Search, X } from "lucide-react";
import { useState } from "react";
import { AppLoader } from "@/components/ui/app-loader";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import type { Profile } from "@/lib/models";
import { usePeopleSearch } from "@/lib/use-people-search";

export function PeopleChooser({ selected, change, excluded = [] }: {
  selected: Profile[]; change: (people: Profile[]) => void; excluded?: string[];
}) {
  const [query, setQuery] = useState("");
  const directory = usePeopleSearch(query);
  const choices = directory.people.filter(person => !excluded.includes(person.id));
  return <div className="people-chooser">
    <label className="search-field"><Search size={17} aria-hidden="true" />
      <input value={query} onChange={event => setQuery(event.target.value)}
        placeholder="Search by name, username, or email" aria-label="Find group members" />
    </label>
    {selected.length > 0 && <div className="member-chips">
      {selected.map(person => <Button key={person.id} variant="outline" size="small"
        aria-label={`Remove ${person.name} from selection`} onClick={() => change(selected.filter(item => item.id !== person.id))}>
        {person.name}<X size={13} />
      </Button>)}
    </div>}
    <div className="member-choices">
      {directory.loading && <AppLoader size="inline" label="Finding people" />}
      {directory.error && <p className="field-error" role="alert">{directory.error}</p>}
      {!directory.loading && !directory.error && !choices.length && <p className="list-empty">No matching people.</p>}
      {choices.map(person => {
        const checked = selected.some(item => item.id === person.id);
        return <label className="member-choice" key={person.id}>
          <Avatar name={person.name} tone={person.tone} src={person.avatarUrl} size="small" />
          <span>{person.name}<small>@{person.username}</small></span>
          <input type="checkbox" checked={checked} disabled={selected.length >= 49 && !checked}
            onChange={event => change(event.target.checked ? [...selected, person] : selected.filter(item => item.id !== person.id))} />
        </label>;
      })}
    </div>
  </div>;
}
