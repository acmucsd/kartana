import { Client } from '@notionhq/client/build/src';
import { CreatePageParameters, PageObjectResponse } from '@notionhq/client/build/src/api-endpoints';
import { DateTime, Interval } from 'luxon';
import {
  BookingStatus,
  EventLocation,
  EventLocationType,
  EventType,
  eventTypes,
  EventVenueChoice,
  eventVenueChoices,
  fundingSponsorStatuses,
  FundingSponsor,
  FundingStatus,
  HostFormResponse,
  NotionCalEvent as INotionCalEvent,
  logisticsBy,
  LogisticsBy,
  notionLocationTag,
  offCampusGuests,
  OffCampusGuests,
  ProjectorStatus,
  projectorStatuses,
  StudentOrg,
  studentOrgs,
  TapStatus,
  TokenEventGroup,
  tokenEventGroups,
  TokenPass,
  tokenPasses,
  NotionRichText,
  NotionCalEventPayload,
} from '../types';
import Logger from '../utils/Logger';
import NotionEventPage from './NotionEventPage';
import { z } from 'zod';

/**
 * Convert a piece of Markdown-compliant text to a RichTextItemRequest for
 * the Notion API.
 *
 * For now, this function doesn't ACTUALLY do what the above text says.
 * We only directly convert text into a Rich Text block that Notion takes.
 *
 * Notion has a weird API, and this is a lot of boilerplate for just inserting text.
 * In the future, this function will also include Markdown parsing to provide formatting
 * support, like italics, bolds, etc.
 *
 * @param text The Markdown-compliant text to convert to Rich Text the Notion API takes.
 * @returns A Rich Text block for the Notion API to digest.
 */
export const toNotionRichText = (text: string): NotionRichText => {
  return [{ text: { content: text } }];
};

/**
 * Get the preferred times for an event to take place.
 *
 * This is a "simple" date parsing function (though admittedly the Google Sheets date format for
 * Google Sheets imports is NOT easy at all to parse).
 *
 * @param response The HostFormResponse for a given NotionCalEvent.
 * @returns The Interval in which a NotionCalEvent takes place.
 */
const getEventInterval = (date: string, startTime: string, endTime: string): Interval => {
  let interval = Interval.fromDateTimes(
    // Convert from the provided host form responses to the DateTime objects.
    // The format string below SEEMS to work for most events, but I MAY be wrong.
    DateTime.fromFormat(`${date} ${startTime}`, 'M/d/yyyy h:mm:ss a'),
    DateTime.fromFormat(`${date} ${endTime}`, 'M/d/yyyy h:mm:ss a'),
  );

  if (!interval.isValid) {
    throw new TypeError("The date couldn't be parsed correctly. Make sure the start time is later than the end time!");
  }

  return interval;
};

/**
 * Gets	and validates the full URL from a user inputted string.
 * This function also accounts for cases when the prefix `https://` is omitted.
 *
 * @param urlString The URL string that the user inputs
 * @param eventName Name of the event, not relevant to URL but is just used for clearer error handling
 * @returns The URL object constructed from the user's input URL
 */
function parseLocationURL(urlString: string, eventName: string): URL | null {
  if (!urlString) return null;

  try {
    const fullUrl = urlString.startsWith('acmurl.com') ? `https://${urlString}` : urlString;
    return new URL(fullUrl);
  } catch (e) {
    Logger.warn(`Event ${eventName} has erroneous location URL input! Setting as null.`, {
      input: urlString,
    });
    return null;
  }
}

/**
 * Parses date and times from user inputted string. Does not validate.
 * Google Forms: date "10/29/2026", time "5:30:00 PM"
 *
 * @param urlString The URL string that the user inputs
 * @param eventName Name of the event, not relevant to URL but is just used for clearer error handling
 * @returns The URL object constructed from the user's input URL
 */
function parseEventDateTime(dateStr: string, timeStr: string): Date | null {
  const d = dateStr.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const t = timeStr.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})\s*(AM|PM)$/i);
  if (!d || !t) return null;

  const [month, day, year] = [Number(d[1]), Number(d[2]), Number(d[3])];
  let hours = Number(t[1]) % 12;
  if (t[4].toUpperCase() === 'PM') hours += 12;

  const result = new Date(year, month - 1, day, hours, Number(t[2]));
  // Reject overflow like 02/31/2026 rolling into March
  if (result.getMonth() !== month - 1 || result.getDate() !== day) return null;
  return result;
}

/**
 * Decides the location of the Notion event.
 * If the majority of online links turn out to be ACMURL, it might be worth querying ACMURL if the specified link is Zoom or Discord.
 *
 * @param eventLocationType data['Where is your event taking place?'],
 * @param idealVenueChoice data['Ideal Venue Choice'],
 * @param link data['Event Link (ACMURL)'],
 * @returns The event location
 */
function getEventLocation(
  eventLocationType: EventLocationType,
  idealVenueChoice: EventVenueChoice,
  link: string,
): EventLocation {
  if (eventLocationType == EventLocationType.NEED_VENUE) return notionLocationTag[idealVenueChoice];
  if (eventLocationType == EventLocationType.OFF_CAMPUS) return 'Off Campus';
  if (eventLocationType == EventLocationType.HAS_VENUE) return 'Other (See Details)';
  if (eventLocationType == EventLocationType.ONLINE) {
    if (link.toLowerCase().includes('discord')) return 'Discord (See Details)';
    if (link.toLowerCase().includes('zoom')) return 'Zoom (See Details)';
    return 'Other (See Details)'; // can't assume what this is
  }
  return 'Other (See Details)'; // this should be unreachable anyways
}

/**
 * Gets TAP status of the event
 *
 * @param eventLocationType data['Where is your event taking place?'],
 * @returns Whether the event requires TAP or not
 */
function getTapStatus(eventLocationType: EventLocationType): TapStatus {
  if (eventLocationType == EventLocationType.OFF_CAMPUS) return 'TAP N/A';
  if (eventLocationType == EventLocationType.ONLINE) return 'TAP N/A';
  if (eventLocationType == EventLocationType.NEED_VENUE) return 'TAP TODO';
  if (eventLocationType == EventLocationType.HAS_VENUE) return 'TAP TODO';
  return 'TAP TODO'; // this should be unreachable anyways
}

const asEnumValues = <T extends string>(values: readonly T[]): [T, ...T[]] => {
  if (values.length === 0) {
    throw new Error('Cannot build zod enum from an empty array.');
  }

  return [...values] as [T, ...T[]];
};

/**
 * Zod schema validating input (HostFormResponse) and mapping to output (INotionCalEvent)
 */
const hostFormShape = {
  // ----------------- STEP 1: Validate Input -----------------
  // Metadata
  'Email Address': z.string().email('Invalid email'),
  Timestamp: z.string(),
  // Section 1
  'Event Title': z.string().min(1, 'Event title is required'),
  'Event description': z.string().min(1, 'Event description is required'),
  'Plain description': z.string().min(1, 'Plain description is required'),
  'Are you planning on inviting off campus guests?': z.enum(asEnumValues(offCampusGuests), {
    errorMap: (event) => ({
      message: `Invalid off campus guest status: ${event}`,
    }),
  }),
  'Event director(s)': z.string().min(1, 'Event directors is required'),
  'Discord names(Event director(s))': z.string().min(1, 'Event director discords are required'),
  'What kind of event is this?': z.enum(asEnumValues(eventTypes)).catch('Other (See Comments)'),
  'Preferred date': z.string(),
  'Preferred start time': z.string(),
  'Preferred end time': z.string(),
  'Additional Date/Time Notes': z.string().optional().default(''),
  'Estimated Attendance?': z.coerce
    .number()
    .int('Attendance must be a whole number')
    .positive('Attendance must be positive'),
  'Check-in Code': z.string().min(1, 'Check-in code is required, else put N/A'),
  'Which of the following organizations are involved in this event?': z.preprocess(
    (val) => (val as string).split(',').map((org) => org.trim()),
    z.array(z.enum(asEnumValues(studentOrgs)).catch('Other' as StudentOrg)),
  ),
  'If this is a collab event, who will be handling the logistics?': z.enum(asEnumValues(logisticsBy), {
    errorMap: (event) => ({
      message: `Invalid logistics handler: ${event}`,
    }),
  }),
  'Which pass will this event be submitted under?': z.enum(asEnumValues(tokenPasses), {
    errorMap: (event) => ({ message: `Invalid pass: ${event}` }),
  }),
  'Which team/community will be using their token?': z.enum(asEnumValues(tokenEventGroups), {
    errorMap: (event) => ({
      message: `Invalid token team/community: ${event}`,
    }),
  }),
  'What token number will you be using?': z.coerce
    .number()
    .int('Token number must be a whole number')
    .nonnegative('Token number cannot be negative'),
  // Section 2
  'Where is your event taking place?': z.nativeEnum(EventLocationType, {
    errorMap: (event) => ({ message: `Invalid event location: ${event}` }),
  }),
  // Section 3 - Conditional based on venue
  'Ideal Venue Choice': z
    .enum(asEnumValues(eventVenueChoices), {
      errorMap: (event) => ({ message: `Invalid venue choice: ${event}` }),
    })
    .catch('Other'), //z.string().optional().default(''),
  'Other venue details?': z.string().optional().default(''),
  'Will you need a projector and/or other tech?': z.enum(asEnumValues(projectorStatuses)).catch('No'),
  'If you need tech or equipment, please specify here': z.string().optional().default(''),
  // Section 4 - Conditional based on venue
  'Event Link (ACMURL)': z.string().optional().default(''),
  // Section 5
  'Will your event require funding?': z.string(),
  // Section 6
  'What food do you need funding for?': z.string().optional().default(''), //LEGACY HEADER THAT STILL EXISTS FOR OLD FORM SUBMISSIONS, BUT NO LONGER VALIDATED AGAINST. REMOVE THIS WHEN THEY MAKE A NEW FORM NEXT YEAR
  'Send the Itemized List Image': z.string().optional().default(''),
  'Please provide an itemized list of foods, tax, and the total (make sure the order is not delivery, does not include tip, or any discounts applied). See example below such that it matches the image you will be providing in the previous question':
    z.string().optional().default(''),
  'Food Pickup Time': z.string().optional().default(''),
  'I understand that I will arrange someone to pickup the food or other items required for my event': z
    .string()
    .optional()
    .default(''),
  'Non-food system requests: Vendor website or menu': z.string().optional().default(''),
  'Is there a sponsor that will pay for this event?': z.enum(asEnumValues(fundingSponsorStatuses)).catch('No'),
  'Any additional funding details?': z.string().optional().default(''),
  // Section 7
  'Will your event require ADDITIONAL marketing?': z.string(),
} satisfies Record<keyof HostFormResponse, z.ZodTypeAny>;

export const HostFormResponseSchema = z
  .object(hostFormShape)
  // ----------------- STEP 2: Manual Validation of Complex Input -----------------
  .superRefine((data, ctx) => {
    // Validating date and times
    const start = parseEventDateTime(data['Preferred date'], data['Preferred start time']);
    const end = parseEventDateTime(data['Preferred date'], data['Preferred end time']);

    if (!start) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['Preferred start time'],
        message: 'Invalid preferred date or start time',
      });
    }
    if (!end) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['Preferred end time'],
        message: 'Invalid preferred end time',
      });
    }
    if (!start || !end) return;

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    if (start < startOfToday) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['Preferred date'],
        message: 'Event start cannot be before today',
      });
    }
    if (end < start) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['Preferred end time'],
        message: 'End time cannot be before start time',
      });
    }
  })
  .superRefine((data, ctx) => {
    // Validating "venue"
    const venue = data['Where is your event taking place?'];

    // Venue is "I need a venue on campus": validate Section 3
    if (venue === EventLocationType.NEED_VENUE) {
      if (data['Ideal Venue Choice'] == 'Other') {
        // ideal venue choice defaults to 'Other' when missing
        if (data['Other venue details?'] == '') {
          // either ideal venue choice is missing but you want a venue on campus
          // or you selected other but left no details
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'Ideal Venue Choice details are missing',
            path: ['Ideal Venue Choice / Other venue details'],
          });
        }
      }
      if (!data['Will you need a projector and/or other tech?']) {
        // not really necessary since this value already defaults to 'No' if empty anyways
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Tech requirements must be specified when you need a venue on campus',
          path: ['Will you need a projector and/or other tech?'],
        });
      }
    }

    // Venue is "My event is online": validate Section 4
    if (venue === EventLocationType.ONLINE) {
      if (!data['Event Link (ACMURL)'] || data['Event Link (ACMURL)'] == '') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Event Link is required for online events',
          path: ['Event Link (ACMURL)'],
        });
      }
    }
  })
  .superRefine((data, ctx) => {
    // Validating "funding"
    const requireFunding = data['Will your event require funding?'] == 'Yes';

    if (requireFunding) {
      if (data['Send the Itemized List Image'] != 'I have uploaded the image to the link') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'You must upload an image of the itemized list of food to the link',
          path: ['Will your event require funding?'],
        });
      }
      if (!data['Food Pickup Time'] || data['Food Pickup Time'] == '') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'You must specify when you are picking up the food',
          path: ['Food Pickup Time'],
        });
      }
      if (
        !data['I understand that I will arrange someone to pickup the food or other items required for my event'] ||
        data['I understand that I will arrange someone to pickup the food or other items required for my event'] !=
          'I agree'
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'You must agree to arrange someone to pickup the food / other items required for the event.',
          path: ['I understand that I will arrange someone to pickup the food or other items required for my event'],
        });
      }
    }
  })
  // ----------------- STEP 3: Map input to output -----------------
  .transform(
    (data): INotionCalEvent => ({
      hostedBy: data['Event director(s)'],
      hostDiscords: data['Discord names(Event director(s))'],
      name: data['Event Title'],
      description: data['Event description'],
      plainDescription: data['Plain description'],
      offCampusGuests: data['Are you planning on inviting off campus guests?'],
      type: data['What kind of event is this?'],
      date: getEventInterval(data['Preferred date'], data['Preferred start time'], data['Preferred end time']),
      dateTimeNotes: data['Additional Date/Time Notes'],
      projectedAttendance: data['Estimated Attendance?'],
      checkinCode: data['Check-in Code'],
      organizations: data['Which of the following organizations are involved in this event?'],
      logisticsBy: data['If this is a collab event, who will be handling the logistics?'],
      tokenPass: data['Which pass will this event be submitted under?'],
      tokenEventGroup: data['Which team/community will be using their token?'],
      tokenUseNum: data['What token number will you be using?'],
      location: getEventLocation(
        data['Where is your event taking place?'],
        data['Ideal Venue Choice'],
        data['Event Link (ACMURL)'],
      ),
      locationDetails: data['Other venue details?'],
      projectorStatus: data['Will you need a projector and/or other tech?'],
      techRequests: data['If you need tech or equipment, please specify here'],
      locationURL: parseLocationURL(data['Event Link (ACMURL)'], data['Event Title']),
      fundingStatus: data['Will your event require funding?'] === 'Yes' ? 'Funding TODO' : 'Funding Not Requested',
      requestedItems: data[
        'Please provide an itemized list of foods, tax, and the total (make sure the order is not delivery, does not include tip, or any discounts applied). See example below such that it matches the image you will be providing in the previous question'
      ]?.slice(0, 2000),
      foodOrder: '',
      foodPickupTime: data['Food Pickup Time']
        ? DateTime.fromFormat(`${data['Preferred date']} ${data['Food Pickup Time']}`, 'M/d/yyyy h:mm:ss a')
        : null,
      nonFoodRequests: data['Non-food system requests: Vendor website or menu'].slice(0, 2000), // Notion field text limit
      fundingSponsor: data['Is there a sponsor that will pay for this event?'],
      additionalFinanceInfo: data['Any additional funding details?'],
      TAPStatus: getTapStatus(data['Where is your event taking place?']),
      bookingStatus:
        data['Where is your event taking place?'] === EventLocationType.NEED_VENUE ? 'Booking TODO' : 'Booking N/A',
    }),
  );

/**
 * NotionCalEvent is a representation of an event stored in the Notion Calendar.
 *
 * This Event can be of any type and does not have to correspond directly to a hosted event
 * from the Host Form necessarily.
 *
 * NotionCalEvent complies with the properties present in the Board Notion calendar, and thus
 * each field maps directly to the Notion Calendar database.
 *
 * The class is completely type-safe, meaning that ANY event that does not dispense a TypeError
 * upon construction can be safely used with the Notion API or any other without causing
 * inconsistencies in what Notion or other API's may store.
 */
export default class NotionCalEvent implements INotionCalEvent {
  // The original HostFormResponse object used to generate this NotionCalEvent.
  readonly response: HostFormResponse;

  // The calendar ID for the location where the Notion Event should exist in.
  readonly parentCalendarID: string;

  // The ID for the location where the related NotionEventPage should exist in.
  // We put this and its setter here since we directly create the NotionEventPage
  // right after uploading the calendar event page, since they are directly linked.
  readonly hostedEventDatabaseID: string;

  // Valid

  readonly hostedBy!: string;

  readonly hostDiscords!: string;

  readonly name!: string;

  readonly description!: string;

  readonly plainDescription!: string;

  readonly offCampusGuests!: OffCampusGuests;

  readonly type!: EventType;

  readonly date!: Interval;

  readonly dateTimeNotes!: string;

  readonly projectedAttendance!: number;

  readonly checkinCode!: string;

  readonly organizations!: StudentOrg[];

  readonly logisticsBy!: LogisticsBy;

  readonly tokenEventGroup!: TokenEventGroup;

  readonly tokenPass!: TokenPass;

  readonly tokenUseNum!: number;

  readonly location!: EventLocation;

  readonly locationDetails!: string;

  readonly projectorStatus!: ProjectorStatus;

  readonly techRequests!: string;

  readonly locationURL!: URL | null;

  readonly fundingStatus!: FundingStatus;

  readonly requestedItems!: string;

  readonly foodOrder!: string;

  readonly foodPickupTime!: DateTime | null;

  readonly nonFoodRequests!: string;

  readonly fundingSponsor!: FundingSponsor;

  readonly additionalFinanceInfo!: string;

  readonly TAPStatus!: TapStatus;

  readonly bookingStatus!: BookingStatus;

  constructor(parentCalendarID: string, hostedEventDatabaseID: string, formResponse: HostFormResponse) {
    this.parentCalendarID = parentCalendarID;
    this.hostedEventDatabaseID = hostedEventDatabaseID;
    this.response = formResponse;

    try {
      const validated = HostFormResponseSchema.parse(formResponse);

      Object.assign(this, validated);
      this as unknown as INotionCalEvent;
    } catch (error) {
      let errorString = `Event creation failed for ${formResponse['Event Title']} submitted by ${formResponse['Email Address']}: \n`;
      if (error instanceof z.ZodError) {
        error.issues.forEach((issue) => {
          errorString += `	${issue.path.join('.')}: ${issue.message} \n`;
        });
        throw new Error(errorString);
      } else {
        errorString += `Error: ${(error as Error).message}`;
        throw new Error(errorString);
      }
    }
  }

  /**
   * Uploads this event to Notion.
   *
   * This operation simply creates a page on the Notion calendar.
   * It will not keep track of it once it is created. This uses the Notion API
   * to submit.
   *
   * This is done by taking the properties of the event and converting
   * them into the properties payload the Notion API requests for. See
   * the API documentation for details of each property's type and contents.
   *
   * @see https://developers.notion.com/reference/post-page
   * @see https://developers.notion.com/reference/page#all-property-values
   * @returns the URL of the created Page for the event.
   */
  public async uploadToNotion(client: Client): Promise<string> {
    const createPagePayload: CreatePageParameters = {
      parent: {
        database_id: this.parentCalendarID,
      },
      properties: {
        Name: {
          title: toNotionRichText(this.name),
        },
        Type: {
          select: { name: this.type },
        },
        'Funding Status': {
          select: { name: this.fundingStatus },
        },
        'TAP Status': {
          select: { name: this.TAPStatus },
        },
        'Logistics By': {
          select: { name: this.logisticsBy },
        },
        // "Funding Manager" omitted.
        //
        // We don't know how to set this yet.

        // "Marketing Description" omitted.
        //
        // The form does not exactly provide a specific way to deduce this.
        ...(this.additionalFinanceInfo
          ? {
              'Additional Finance Info': {
                rich_text: toNotionRichText(this.additionalFinanceInfo),
              },
            }
          : {}),
        Location: {
          select: { name: this.location },
        },
        // Booking Time omitted.

        // "Event Coordinator" omitted.
        //
        // EC's will assign themselves an event to deal with, per
        // spec of pipeline.

        // "Check-in Code" omitted.
        //
        // This is set by EC's and Marketing, not us.
        'Booking Status': {
          select: { name: this.bookingStatus },
        },
        Organizations: {
          multi_select: this.organizations.map((org) => {
            return { name: org };
          }),
        },
        'Projected Attendance': {
          number: this.projectedAttendance,
        },
        // Check whether the location URL is empty before adding it.
        //
        // This is required until the Host Form guarantees the Event Link field
        // is filled regardless of situation.
        // TODO Remove this along with null check for Event Link field.
        ...(this.locationURL
          ? {
              'Location URL': {
                url: this.locationURL.host + this.locationURL.pathname,
              },
            }
          : {}),

        // "YouTube Link" omitted.
        //
        // We don't get this from the host form.
        ...(this.checkinCode
          ? {
              'Check-in Code': {
                rich_text: toNotionRichText(this.checkinCode),
              },
            }
          : {}),

        // "AV Equipment" omitted.
        //
        // We don't automatically assign this.
        // "Drive Link" omitted.
        //
        // We don't know how to set this yet.
        ...(this.techRequests
          ? {
              'Tech Requests': {
                rich_text: toNotionRichText(this.techRequests),
              },
            }
          : {}),

        'Projector?': {
          select: { name: this.projectorStatus },
        },
        // "Other Graphics" omitted
        //
        // We don't know how to set this yet.

        'Hosted by': {
          rich_text: toNotionRichText(this.hostedBy),
        },

        Discord: {
          rich_text: toNotionRichText(this.hostDiscords),
        },

        ...(this.locationDetails
          ? {
              'Location Details': {
                rich_text: toNotionRichText(this.locationDetails),
              },
            }
          : {}),

        ...(this.fundingSponsor
          ? {
              'Sponsor?': {
                select: { name: this.fundingSponsor },
              },
            }
          : {}),

        ...(this.foodPickupTime
          ? {
              'Food Pickup Time': {
                date: {
                  start: this.foodPickupTime.toISO(),
                },
              },
            }
          : {}),

        ...(this.description
          ? {
              'Event Description': {
                rich_text: toNotionRichText(this.description),
              },
            }
          : {}),
        ...(this.plainDescription
          ? {
              'Plain Description': {
                rich_text: toNotionRichText(this.plainDescription),
              },
            }
          : {}),
        'Off Campus Guests': {
          select: { name: this.offCampusGuests },
        },
        // "Booking Confirmation" omitted.
        //
        // We DEFINITELY don't add this, since we don't automate
        // booking requests.

        // "PR Manager" omitted.
        //
        // We don't know who will manage this event yet.
        Date: {
          date: {
            start: this.date.start.toISO(),
            end: this.date.end.toISO(),
          },
        },

        ...(this.requestedItems
          ? {
              'Requested Items': {
                rich_text: toNotionRichText(this.requestedItems),
              },
            }
          : {}),

        ...(this.foodOrder
          ? {
              'Food Order': {
                rich_text: toNotionRichText(this.foodOrder),
              },
            }
          : {}),

        ...(this.nonFoodRequests
          ? {
              'Non-food Requests': {
                rich_text: toNotionRichText(this.nonFoodRequests),
              },
            }
          : {}),

        ...(this.dateTimeNotes
          ? {
              'Date/Time Notes': {
                rich_text: toNotionRichText(this.dateTimeNotes),
              },
            }
          : {}),
        // "Historian Onsite" omitted.
        //
        // We don't know this yet.
        'Token Pass': {
          select: { name: this.tokenPass },
        },
        'Token Event Group': {
          select: { name: this.tokenEventGroup },
        },
        ...(this.tokenUseNum
          ? {
              'Token Use Number': {
                number: this.tokenUseNum,
              },
            }
          : {}),
      } satisfies NotionCalEventPayload,
    };

    // Upload the event to Notion's API. If this errors, out, we'll need to
    // send a message to Discord paging me about the issue.
    //
    // For now, just throw the error.
    const response = (await client.pages.create(createPagePayload)) as PageObjectResponse;

    // Next, we create and link the related Notion Hosted Event Page.
    const linkedEventPage = new NotionEventPage(this.name, this.date.start);
    linkedEventPage.setCalendarEventID(response.id);
    linkedEventPage.setDatabaseID(this.hostedEventDatabaseID);
    await linkedEventPage.uploadToNotion(client);

    // Once this is all complete, we return the created Calendar Event URL.
    Logger.debug(`Page ${response.id} created for event "${this.name}"`);
    return response.url;
  }
}
