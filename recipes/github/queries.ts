// The GraphQL the fetch script sends through `gh api graphql`, read-only, and the shapes GitHub
// answers with. Each query is named, so a fake `gh` (tests/github-fetch.test.ts) can answer it.

/** A connection's paging, as GitHub gives it. */
export interface PageInfo {
    hasNextPage: boolean;
    endCursor: string | null;
}

export interface Connection<T> {
    totalCount?: number;
    pageInfo?: PageInfo;
    nodes: T[];
}

/** One page of `ISSUE_LIST_QUERY`. */
export interface IssueListPage {
    totalCount: number;
    pageInfo: PageInfo;
    edges: { cursor: string; node: { id: string } }[];
}

export interface IssueRef {
    id: string;
    number: number;
    url?: string;
    repository: { nameWithOwner: string };
}

export interface FieldValueNode {
    __typename: string;
    optionId?: string | null;
    options?: { id: string }[];
    value?: string | number | null;
    field?: { id?: string } | null;
}

export interface IssueNode extends IssueRef {
    title: string;
    body: string;
    url: string;
    state: "OPEN" | "CLOSED";
    stateReason: string | null;
    createdAt: string;
    updatedAt: string;
    closedAt: string | null;
    author: { login: string; url: string } | null;
    status: { id: string; name: string } | null;
    issueType: { id: string; name: string } | null;
    milestone: { number: number } | null;
    labels: Connection<{ name: string }>;
    assignees: Connection<UserNode>;
    parent: IssueRef | null;
    subIssues: Connection<IssueRef>;
    blockedBy: Connection<IssueRef>;
    issueFieldValues: Connection<FieldValueNode>;
}

export interface UserNode {
    id?: string;
    login: string;
    name: string | null;
    url: string;
}

export interface StatusNode {
    id: string;
    name: string;
    category: { key: string; state: string; stateReason: string | null } | null;
}

export interface OptionNode {
    id: string;
    name: string;
    color: string | null;
    description: string | null;
    priority: number | null;
}

export interface FieldNode {
    __typename: string;
    id?: string;
    name?: string;
    options?: OptionNode[];
}

export interface RepoNode {
    nameWithOwner: string;
    url: string;
    planningStatuses: Connection<StatusNode> | null;
    issueTypes: Connection<{ id: string; name: string; color: string | null }> | null;
    issueFields: Connection<FieldNode> | null;
}

/** One of `REPOSITORIES_QUERY`'s. */
export interface ListedNode {
    nameWithOwner: string;
    isArchived: boolean;
    open: { totalCount: number };
    all: { totalCount: number };
}

export interface LabelNode {
    name: string;
    color: string | null;
    description: string | null;
}

export interface MilestoneNode {
    number: number;
    title: string;
    dueOn: string | null;
    closed: boolean;
}

const REF = "id number url repository { nameWithOwner }";
const FIELD_ID = ["Date", "MultiSelect", "Number", "SingleSelect", "Text"]
    .map((kind) => `... on IssueField${kind} { id }`)
    .join(" ");

/** Everything read of an issue. The caps: GitHub's 100 sub-issues and 50 links, 10 assignees. */
export const ISSUE_PARTS = `
fragment IssueParts on Issue {
  ${REF} title body url state stateReason createdAt updatedAt closedAt
  author { login url }
  status { id name }
  issueType { id name }
  milestone { number }
  labels(first: 100) { totalCount nodes { name } }
  assignees(first: 20) { totalCount nodes { login name url } }
  parent { ${REF} }
  subIssues(first: 100) { totalCount nodes { ${REF} } }
  blockedBy(first: 50) { totalCount nodes { ${REF} } }
  issueFieldValues(first: 50) { totalCount nodes { __typename
    ... on IssueFieldSingleSelectValue { optionId field { ${FIELD_ID} } }
    ... on IssueFieldMultiSelectValue { options { id } field { ${FIELD_ID} } }
    ... on IssueFieldDateValue { value field { ${FIELD_ID} } }
    ... on IssueFieldNumberValue { value field { ${FIELD_ID} } }
    ... on IssueFieldTextValue { value field { ${FIELD_ID} } }
  } }
}`;

const OPTION = "options { id name color description priority }";

export const REPO_QUERY = `
query Repo($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    nameWithOwner url
    planningStatuses(first: 100) { nodes { id name category { key state stateReason } } }
    issueTypes(first: 100) { nodes { id name color } }
    issueFields(first: 100) { nodes { __typename
      ... on IssueFieldSingleSelect { id name ${OPTION} }
      ... on IssueFieldMultiSelect { id name ${OPTION} }
      ... on IssueFieldDate { id name }
      ... on IssueFieldNumber { id name }
      ... on IssueFieldText { id name }
    } }
  }
}`;

/** One page of a repository's connection; `selection` is what each node gives. */
function pageQuery(name: string, connection: string, selection: string, args = ""): string {
    return `
query ${name}($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    ${connection}(first: 100, after: $after${args}) { pageInfo { hasNextPage endCursor } nodes { ${selection} } }
  }
}`;
}

export const LABELS_QUERY = pageQuery("Labels", "labels", "name color description");
export const USERS_QUERY = pageQuery("Users", "assignableUsers", "id login name url");
export const MILESTONES_QUERY = pageQuery(
    "Milestones",
    "milestones",
    "number title dueOn closed",
    ", states: [OPEN, CLOSED], orderBy: { field: NUMBER, direction: ASC }",
);

/** The repositories this login owns, collaborates on or has through an organization, the latest pushed to first. */
export const REPOSITORIES_QUERY = `
query Repositories($after: String) {
  viewer {
    repositories(first: 100, after: $after, affiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER],
      ownerAffiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER], orderBy: { field: PUSHED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes { nameWithOwner isArchived open: issues(states: OPEN) { totalCount } all: issues { totalCount } }
    }
  }
}`;

const ISSUES_ORDER = "states: [OPEN, CLOSED], orderBy: { field: CREATED_AT, direction: ASC }";

/** The issues' ids and cursors alone, and how many there are: quick to read, and where each page of the issues themselves starts. */
export const ISSUE_LIST_QUERY = `
query IssueList($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    issues(first: 100, after: $after, ${ISSUES_ORDER}) {
      totalCount
      pageInfo { hasNextPage endCursor }
      edges { cursor node { id } }
    }
  }
}`;

/** Issues come this many a page: their bodies make the pages heavy. */
export const ISSUES_PAGE = 25;

export const ISSUES_QUERY = `
query Issues($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    issues(first: ${ISSUES_PAGE}, after: $after, ${ISSUES_ORDER}) {
      pageInfo { hasNextPage endCursor }
      nodes { ...IssueParts }
    }
  }
}
${ISSUE_PARTS}`;
