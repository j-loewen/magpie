import { z } from 'zod';

/**
 * Stable codes of the errors users can get to see. The web app translates them (`errors.<code>` in
 * its locale files, where every code needs a text); the English message that comes with a code is
 * for API users and the fallback.
 */
export const ERROR_CODES = [
  // General
  'bad_request', 'unauthorized', 'forbidden', 'not_found', 'conflict', 'internal', 'rate_limited', 'too_large',
  // Validation rules
  'required', 'too_short', 'too_long', 'username_format', 'pin_format', 'invalid_content', 'missing_name', 'missing_url', 'missing_file',
  'mindmap_too_big', 'mindmap_too_deep', 'text_too_long', 'text_too_deep', 'no_topics', 'no_web_address',
  // Accounts and sign-in
  'admin_only', 'wrong_login', 'wrong_current_password', 'username_taken', 'registration_disabled', 'last_admin',
  'delete_self', 'user_not_found', 'identity_taken', 'provider_in_use', 'not_connected', 'set_password_first',
  'sso_not_set_up', 'sso_cancelled', 'sso_unreachable', 'sso_failed', 'sso_failed_reason', 'sso_provider_failed',
  'sso_account_unreadable', 'sso_expired', 'sso_signed_out', 'sso_link_failed', 'sso_no_account',
  // Folders, notes and sharing
  'folder_not_found', 'note_not_found', 'folder_view_only', 'note_view_only', 'folder_owner_only', 'note_owner_only',
  'trash_folder_not_found', 'trash_note_not_found', 'folder_top_level', 'note_top_level', 'folder_other_owner',
  'note_other_owner', 'folder_into_itself', 'unknown_note_type', 'note_id_taken', 'note_not_editable', 'note_changed',
  'already_owner', 'not_shared',
  // Files of File notes
  'file_missing', 'upload_too_large',
  // Private folders
  'private_needs_secret', 'unlock_to_delete', 'needs_account_password', 'wrong_account_password', 'no_secret',
  'locked', 'locked_out', 'wrong_pin', 'wrong_password',
  // Import
  'import_too_many_folders', 'import_too_many_notes', 'import_newer_version', 'import_damaged', 'import_unsupported',
  'import_nothing', 'import_nothing_reason', 'archive_too_many_files', 'archive_too_large', 'archive_unreadable',
  'file_too_large', 'file_unreadable', 'file_unsupported', 'not_web_address',
  // Link previews
  'link_invalid', 'link_protocol', 'link_private_network', 'link_site_not_found', 'link_too_many_redirects',
  'link_bad_compression', 'link_timeout', 'link_refused', 'link_closed', 'link_certificate', 'link_failed',
  'link_failed_reason', 'link_http_status', 'link_robot_check', 'link_robot_check_solver', 'link_details_missing', 'solver_too_much_data',
  'solver_timeout', 'solver_unreachable', 'solver_bad_answer', 'solver_no_page', 'solver_error',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** Values in an error's text. `count` picks the plural form; `reasonCode` is the error code of `reason`. */
export type ErrorParams = Record<string, string | number>;

/** What the web app needs to show an error in the user's language. */
export const errorInfoSchema = z.object({
  code: z.enum(ERROR_CODES),
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});
export type ErrorInfo = z.infer<typeof errorInfoSchema>;

/** Body of every error response. */
export interface ApiError {
  /** An ErrorCode (or another code, for errors users do not normally get to see). */
  error: string;
  /** In English. */
  message: string;
  params?: ErrorParams;
  details?: unknown;
}

/** Options of a custom zod rule (`refine`, `addIssue`) whose message can be translated. */
export const rule = (message: string, code: ErrorCode, values?: ErrorParams) => ({ message, params: { error: code, values } });

/** The error of a failed zod rule; undefined for rules without a text of their own (wrong types etc.). */
export function issueError(issue: z.core.$ZodIssue | undefined): ErrorInfo | undefined {
  if (issue?.code === 'custom' && issue.params?.error) {
    return { code: issue.params.error as ErrorCode, params: issue.params.values as ErrorParams | undefined };
  }
  if (issue?.code === 'too_small' && issue.origin === 'string') {
    const count = Number(issue.minimum);
    return count === 1 ? { code: 'required' } : { code: 'too_short', params: { count } };
  }
  if (issue?.code === 'too_big' && issue.origin === 'string') return { code: 'too_long', params: { count: Number(issue.maximum) } };
  return undefined;
}
