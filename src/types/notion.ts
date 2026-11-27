import { GetUserResponse } from '@notionhq/client/build/src/api-endpoints';
import { notionCalSchema } from '../assets';
import { DateTime, Interval } from 'luxon';

function extractNames<T extends readonly { name: string }[]>(arr: T) {
  return arr.map((o) => o.name) as {
    readonly [K in keyof T]: T[K] extends { name: infer N } ? N : never;
  };
}

// ==========================================================================================
// Types generic to Notion
// ==========================================================================================

export type NotionRichText = [{ text: { content: string } }];

export type NotionCalEventProps = keyof typeof notionCalSchema;

type PayloadByType = {
  title: { title: NotionRichText };
  rich_text: { rich_text: NotionRichText };
  select: { select: { name: string } };
  multi_select: { multi_select: { name: string }[] };
  number: { number: number };
  url: { url: string };
  date: { date: { start: string; end?: string } };
  // below are fields we don't really manage
  people: any;
  files: any;
  relation: any;
};

// This is what we send to Notion to add a new event
export type NotionCalEventPayload = {
  [K in NotionCalEventProps]?: PayloadByType[(typeof notionCalSchema)[K]['type']];
};

//export type NotionCalEventSchemaType = (typeof notionCalSchema)[NotionCalEventProps]['type'];

// ==========================================================================================
// Types specific to our Google-Sheets-to-Notion pipeline
// ==========================================================================================

// Contains only the props we manage through our pipeline.
export interface NotionCalEvent {
  readonly name: string;
  readonly description: string;
  readonly hostedBy: string;
  readonly hostDiscords: string;
  readonly plainDescription: string;
  readonly offCampusGuests: OffCampusGuests;
  readonly type: EventType;
  readonly date: Interval;
  readonly dateTimeNotes: string;
  readonly projectedAttendance: number;
  readonly checkinCode: string;
  readonly organizations: StudentOrg[];
  readonly logisticsBy: LogisticsBy;
  readonly tokenEventGroup: TokenEventGroup;
  readonly tokenPass: TokenPass;
  readonly tokenUseNum: number;
  readonly location: EventLocation;
  readonly locationDetails: string;
  readonly projectorStatus: ProjectorStatus;
  readonly techRequests: string;
  readonly locationURL: URL | null;
  readonly fundingStatus: FundingStatus;
  readonly foodOrder: string;
  readonly requestedItems: string;
  readonly foodPickupTime: DateTime | null;
  readonly nonFoodRequests: string;
  readonly fundingSponsor: FundingSponsor;
  readonly additionalFinanceInfo: string;
  readonly TAPStatus: TapStatus;
  readonly bookingStatus: BookingStatus;
}

export const offCampusGuests = extractNames(notionCalSchema['Off Campus Guests'].select.options);
export const eventTypes = extractNames(notionCalSchema.Type.select.options);
export const studentOrgs = extractNames(notionCalSchema.Organizations.multi_select.options);
export const logisticsBy = extractNames(notionCalSchema['Logistics By'].select.options);
export const tokenEventGroups = extractNames(notionCalSchema['Token Event Group'].select.options);
export const tokenPasses = extractNames(notionCalSchema['Token Pass'].select.options);
export const eventLocations = extractNames(notionCalSchema.Location.select.options);
export const projectorStatuses = extractNames(notionCalSchema['Projector?'].select.options);
export const fundingStatuses = extractNames(notionCalSchema['Funding Status'].select.options);
export const fundingSponsorStatuses = extractNames(notionCalSchema['Sponsor?'].select.options);
export const tapStatuses = extractNames(notionCalSchema['TAP Status'].select.options);
export const bookingStatuses = extractNames(notionCalSchema['Booking Status'].select.options);
export enum EventLocationType {
  NEED_VENUE = 'I need a venue on campus',
  HAS_VENUE = 'My event is on campus but I can take care of the booking',
  OFF_CAMPUS = 'My event is off campus',
  ONLINE = 'My event is online',
}

// A Notion User.
export type NotionUser = GetUserResponse;

export type OffCampusGuests = (typeof offCampusGuests)[number];

export const isOffCampusGuests = (possibleOffCampusGuests: string): possibleOffCampusGuests is OffCampusGuests => {
  return offCampusGuests.includes(possibleOffCampusGuests as OffCampusGuests);
};

/**
 * The Type of NotionEvent held.
 */
export type EventType = (typeof eventTypes)[number];

/**
 * User-defined Type Guard for the EventType.
 *
 * @param type A random string.
 * @returns Whether the parameter complies with the EventType type.
 */
export const isEventType = (type: string): type is EventType => {
  return eventTypes.includes(type as EventType);
};

/**
 * Any student organizations ACM collaborates with or has Events hosted with.
 */
export type StudentOrg = (typeof studentOrgs)[number];

/**
 * User-defined Type Guard for StudentOrg.
 *
 * @param org A random string.
 * @returns Whether the parameter complies with the StudentOrg type.
 */
export const isStudentOrg = (org: string): org is StudentOrg => {
  return studentOrgs.includes(org as StudentOrg);
};

export type LogisticsBy = (typeof logisticsBy)[number];

export const isLogisticsBy = (by: string): by is LogisticsBy => {
  return logisticsBy.includes(by as LogisticsBy);
};

/**
 * Any student organizations ACM collaborates with or has Events hosted with.
 */
export type TokenEventGroup = (typeof tokenEventGroups)[number];

/**
 * User-defined Type Guard for StudentOrg.
 *
 * @param org A random string.
 * @returns Whether the parameter complies with the StudentOrg type.
 */
export const isTokenEventGroup = (group: string): group is TokenEventGroup => {
  return tokenEventGroups.includes(group as TokenEventGroup);
};

export type TokenPass = (typeof tokenPasses)[number];

export const isTokenPass = (pass: string): pass is TokenPass => {
  return tokenPasses.includes(pass as TokenPass);
};

// The location for a NotionEvent.
//
// This is limited to the values available in the Notion Calendar.
export type EventLocation = (typeof eventLocations)[number];

/**
 * Converter from the Host Form's locations to the Notion Calendar
 * entries for locations.
 *
 * Since they don't map 1:1, this effectively converts them properly.
 */
export const notionLocationTag = {
  'CSE 1202': 'CSE 1202',
  'CSE 4140': 'CSE 4140',
  'CSE B225': 'CSE B225 (Fishbowl)',
  'CSE Labs': 'Other (See Details)',
  'Design and Innovation Building Room 202/208': 'Design and Innovation Building 202/208',
  'Design and Innovation Building Room 306': 'Design and Innovation Building 306',
  'Design and Innovation Building Room 307': 'Design and Innovation Building 307',
  'Fung Auditorium (Paid)': 'Fung Auditorium',
  'Henry Booker Room': 'Henry Booker Room',
  'Jacobs Room 2315': 'Jacobs Room 2315',
  'Lecture Hall': 'Lecture Hall',
  'Library Walk': 'Library Walk',
  'PC Bear Room': 'PC Bear Room',
  'PC Eleanor Roosevelt Room': 'PC Eleanor Roosevelt Room',
  'PC Forum': 'PC Forum',
  'PC Green Room': 'PC Green Room',
  'PC Marshall Room': 'PC Marshall Room',
  'PC Muir Room': 'PC Muir Room',
  'PC Red Shoe Room': 'PC Red Shoe Room',
  'PC Revelle Room': 'PC Revelle Room',
  'PC Warren Room': 'PC Warren Room',
  'PC East Ballroom': 'PC East Ballroom',
  'PC West Ballroom': 'PC West Ballroom',
  'Sixth College Lodge': 'Sixth College Lodge',
  'Student Services Center Multi-Purpose Room (Paid)': 'Student Services Center Multi-Purpose Room',
  'SME ASML Room': 'SME ASML Room',
  'Warren Bear': 'Warren Bear',
  'Warren Mall': 'Warren Mall',
  'Off Campus': 'Off Campus',
  Other: 'Other (See Details)',
} satisfies Record<string, EventLocation>;
export type EventVenueChoice = keyof typeof notionLocationTag;
export const eventVenueChoices = Object.keys(notionLocationTag) as EventVenueChoice[];

export type ProjectorStatus = (typeof projectorStatuses)[number];

export const isProjectorStatus = (status: string): status is ProjectorStatus => {
  return projectorStatuses.includes(status as ProjectorStatus);
};

export type FundingStatus = (typeof fundingStatuses)[number];

export const isFundingStatus = (status: string): status is FundingStatus => {
  return fundingStatuses.includes(status as FundingStatus);
};

export type FundingSponsor = (typeof fundingSponsorStatuses)[number];

export const isFundingSponsor = (sponsor: string): sponsor is FundingSponsor => {
  return fundingSponsorStatuses.includes(sponsor as FundingSponsor);
};

export type TapStatus = (typeof tapStatuses)[number];

export const isTapStatuses = (status: string): status is TapStatus => {
  return tapStatuses.includes(status as TapStatus);
};

export type BookingStatus = (typeof bookingStatuses)[number];

export const isBookingStatus = (status: string): status is BookingStatus => {
  return bookingStatuses.includes(status as BookingStatus);
};
