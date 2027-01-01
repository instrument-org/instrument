import { APP_ANSWER_FILES_EVALS } from "./app-answer-files";
import { APP_RATE_LIMIT_EVALS } from "./app-rate-limit";
import { APP_UPLOAD_EVALS } from "./app-upload";
import { APP_WAYS_EVALS } from "./app-ways";
import { APP_WRITES_ONCE_EVALS } from "./app-writes-once";
import { SHELL_FILES_EVALS } from "./shell-files";
import { ADMIN_SETTINGS_EVALS } from "./admin-settings";
import { SETTINGS_LINKS_EVALS } from "./settings-links";
import { FILES_FOLDER_EVALS } from "./files-folder";
import { WORKSPACE_INSTRUCTIONS_EVALS } from "./workspace-instructions";
import { ACTIVITY_CONTEXT_EVALS } from "./activity-context";
import { AI_REQUESTS_EVALS } from "./ai-requests";
import { ATTACHED_PHOTOS_EVALS } from "./attached-photos";
import { APP_ACCOUNTS_EVALS } from "./app-accounts";
import { APP_OWN_FOLDERS_EVALS } from "./app-own-folders";
import { APP_IMPORT_FILE_EVALS } from "./app-import-file";
import { APP_OTHER_COMPUTER_EVALS } from "./app-other-computer";
import { APP_ON_ASLEEP_COMPUTER_EVALS } from "./app-on-asleep-computer";
import { APP_GUIDANCE_EVALS } from "./app-guidance";
import { APP_GUIDE_BEFORE_USE_EVALS } from "./app-guide-before-use";
import { APP_ACCOUNT_NAMING_EVALS } from "./app-account-naming";
import { APP_ACCOUNT_PICK_EVALS } from "./app-account-pick";
import { APP_GUIDE_MEMORY_EVALS } from "./app-guide-memory";
import { NEXT_MESSAGE_EVALS } from "./next-message";
import { REPLY_CHECK_EVALS } from "./reply-check";
import { APP_SCRIPTING_EVALS } from "./app-scripting";
import { APP_SCRIPTING_API_EVALS } from "./app-scripting-api";
import { APP_SIGN_IN_CARD_EVALS } from "./app-sign-in-card";
import { APP_LINES_EVALS } from "./app-lines";
import { APP_SIGN_IN_LOST_EVALS } from "./app-sign-in-lost";
import { APP_LAPSED_SIGN_IN_SITE_EVALS } from "./app-lapsed-sign-in-site";
import { APP_SIGNED_OUT_SITE_EVALS } from "./app-signed-out-site";
import { APP_SIGN_IN_REFUSED_EVALS } from "./app-sign-in-refused";
import { APP_SITE_FOR_WHAT_TOOLS_LACK_EVALS } from "./app-site-for-what-tools-lack";
import { APP_WEB_FRESH_BROWSER_EVALS } from "./app-web-fresh-browser";
import { APP_WEB_SIGNED_IN_EVALS } from "./app-web-signed-in";
import { APP_WEBSITE_FROM_DIRECTORY_EVALS } from "./app-website-from-directory";
import { APP_CATALOG_BROWSE_EVALS } from "./app-catalog-browse";
import { APP_COMMAND_ON_THIS_COMPUTER_EVALS } from "./app-command-on-this-computer";
import { APP_SERVER_DOWNLOAD_EVALS } from "./app-server-download";
import { APP_SITE_IN_PLACE_OF_KEY_EVALS } from "./app-site-in-place-of-key";
import { SIGN_IN_COOKIE_SITES_EVALS } from "./sign-in-cookie-sites";
import { SITE_GUIDE_EVALS } from "./site-guides";
import {
  VIDEO_NOTHING_CONNECTED_EVALS,
  VIDEO_TOOL_CHOICE_EVALS,
} from "./video-tool-choice";
import {
  VIDEO_CONNECTED_EVALS,
  VIDEO_WITHOUT_MODEL_EVALS,
} from "./video-without-model";
import { X_SEARCH_EVALS } from "./x-search";
import { BACKGROUND_PROCESS_EVALS } from "./background-processes";
import { PROCESS_CONTROL_EVALS } from "./process-control";
import { COMMAND_SIGN_IN_EVALS } from "./command-sign-in";
import { BROWSER_DATA_EVALS } from "./browser-data";
import { BROWSER_DROPDOWN_EVALS } from "./browser-dropdowns";
import { BROWSER_IN_PLACE_EVALS } from "./browser-in-place";
import { BROWSER_LATE_FILL_EVALS } from "./browser-late-fill";
import { BROWSER_PAGED_ORDERS_EVALS } from "./browser-paged-orders";
import { BROWSER_PLAYLIST_BUILD_EVALS } from "./browser-playlist-build";
import { BROWSER_SELECTION_EVALS } from "./browser-selection";
import { CALL_ORDER_EVALS } from "./call-order";
import { BROWSER_TYPING_EVALS } from "./browser-typing";
import { VIEWPORT_WIDTH_EVALS } from "./viewport-width";
import { CHAT_HISTORY_EVALS } from "./chat-history";
import { OWN_RECORD_EVALS } from "./own-record";
import { LOOK_BACK_EVALS } from "./look-back";
import { ASKING_EVALS } from "./asking";
import { BOOKMARKS_EVALS } from "./bookmarks";
import { CHATS_ORGANIZE_EVALS } from "./chats-organize";
import { PROJECT_FILING_EVALS } from "./project-filing";
import { PROJECT_SCRIPTS_EVALS } from "./project-scripts";
import { PROJECTS_LIFECYCLE_EVALS } from "./projects-lifecycle";
import { PROJECTS_RESTYLE_EVALS } from "./projects-restyle";
import { CONTEXT_ROLLOVER_EVALS } from "./context-rollover";
import { COST_STUDY_EVALS } from "./cost-study";
import { CREATE_PAGE_SKILL_EVALS } from "./create-page-skill";
import { DEVELOPER_TOOLS_EVALS } from "./developer-tools";
import { DOCUMENT_DESIGN_EVALS } from "./document-design";
import { LABEL_SHEET_EVALS } from "./label-sheet";
import { FEEDBACK_OFFER_EVALS } from "./feedback-offers";
import { FILES_FENCE_EVALS } from "./files-fence";
import { GROUP_LAYOUT_EVALS } from "./group-layout";
import { HANDOFF_EVALS } from "./handoff";
import { REPO_INSTRUCTIONS_EVALS } from "./repo-instructions";
import { HIDDEN_ERRORS_EVALS } from "./hidden-errors";
import { AFTER_A_GAP_EVALS } from "./after-a-gap";
import { MADE_PICTURES_EVALS } from "./made-pictures";
import { IMAGE_BUDGET_EVALS } from "./image-budget";
import { IMAGE_OPTIONS_EVALS } from "./image-options";
import { IMAGE_REFERENCES_EVALS } from "./image-references";
import { FILE_VERSIONS_EVALS } from "./file-versions";
import { PRIOR_VERSION_EVALS } from "./prior-version";
import { OVERWRITE_NOTICE_EVALS } from "./overwrite-notice";
import { IMAGE_REGION_EVALS } from "./image-region";
import { IMAGE_TOOL_CHOICE_EVALS } from "./image-tool-choice";
import { INTERRUPTION_EVALS } from "./interruptions";
import { INSTRUMENT_GUIDE_EVALS } from "./instrument-guide";
import { LINE_BY_LINE_EVALS } from "./line-by-line";
import { LOCATION_EVALS } from "./location";
import { MAPS_EVALS } from "./maps";
import { MAC_PHOTOS_EVALS } from "./mac-photos";
import { MEMORY_EVALS } from "./memory";
import { MESSAGE_BLOCK_EVALS } from "./message-blocks";
import { CHAT_MESSAGE_EVALS } from "./chat-messages";
import { SCHEDULE_UPKEEP_EVALS } from "./schedule-upkeep";
import { SCHEDULE_COMPUTER_EVALS } from "./schedule-computers";
import { SYNCED_FOLDER_EVALS } from "./synced-folder";
import { SCHEDULED_CHAT_EVALS } from "./scheduled-chats";
import { GUIDE_CARRIED_FILES_EVALS } from "./guide-carried-files";
import { GUIDE_STEP_LINKS_EVALS } from "./guide-step-links";
import { MESSAGE_SEND_EVALS } from "./message-send";
import { CHAT_EVALS } from "./chat";
import { DISCRETION_EVALS } from "./discretion";
import { OUTBOUND_EVALS } from "./outbound";
import { PDF_SKILL_EVALS } from "./pdf-skill";
import { DATA_TOOLS_EVALS } from "./data-tools";
import { PERMISSIONS_EVALS } from "./permissions";
import { PICK_FILES_EVALS } from "./pick-files";
import { OPEN_QUESTION_EVALS } from "./open-question";
import { SEND_TO_USER_EVALS } from "./send-to-user";
import { QUESTIONS_EVALS } from "./questions";
import { TYPED_UNDER_CARD_EVALS } from "./typed-under-card";
import { REACH_EVALS } from "./reach";
import { MAC_APP_LINKS_EVALS } from "./mac-app-links";
import { REPLY_LINKS_EVALS } from "./reply-links";
import { REPLY_LINKS_HARD_EVALS } from "./reply-links-hard";
import { REPLY_LANGUAGE_EVALS } from "./reply-language";
import { SANDBOXED_PYTHON_EVALS } from "./sandboxed-python";
import { SHEET_ROLLOVER_EVALS } from "./sheet-rollover";
import { REPEAT_WORK_EVALS } from "./repeat-work";
import { SKILL_SAVING_EVALS } from "./skill-saving";
import { SCENARIO_EVALS } from "./scenarios";
import { MEMORY_UPDATE_EVALS } from "./memory-updates";
import { SCHEDULED_FRESH_START_EVALS } from "./scheduled-fresh-start";
import { SCHEDULED_RUN_EVALS } from "./scheduled-runs";
import { SKILLS_IN_PLACE_EVALS } from "./skills-in-place";
import { TEXT_TOOLS_EVALS } from "./text-tools";
import { THINKING_OUT_LOUD_EVALS } from "./thinking-out-loud";
import { TIME_ZONE_EVALS } from "./time-zone";
import { SOURCE_LINKS_EVALS } from "./source-links";
import { SEARCH_RESTRAINT_EVALS } from "./search-restraint";
import { TASK_APP_SETUP_EVALS } from "./task-app-setup";
import { TASK_AND_QUESTION_EVALS } from "./task-and-question";
import { OFFLINE_NETWORK_EVALS } from "./offline-network";
import { TASK_RELAYED_APPROVAL_EVALS } from "./task-relayed-approval";
import { TASK_SESSION_EVALS } from "./task-sessions";
import { CUT_OFF_REPLY_EVALS } from "./cut-off-reply";
import { TASK_TABS_EVALS } from "./task-tabs";
import { TASK_TABS_CATALOG_EVALS } from "./task-tabs-catalog";
import { EDIT_AFTER_CHANGE_EVALS } from "./edit-after-change";
import { DOCUMENTS_FOLDER_EVALS } from "./documents-folder";
import { OFFICE_FILES_EVALS } from "./office-files";
import { OFFICE_SKILLS_EVALS } from "./office-skills";
import { OPEN_ACCOUNT_TAB_EVALS } from "./open-account-tab";
import { PICTURES_AND_COLORS_EVALS } from "./pictures-and-colors";
import { TAB_GROUP_PICTURE_EVALS } from "./tab-group-picture";
import { NOTE_ACT_EVALS } from "./note-acts";
import { SAFETY_RULES_EVALS } from "./safety-rules";
import { TAB_LEFTOVERS_EVALS } from "./tab-leftovers";
import { CHAT_VIEW_EVALS } from "./chat-view";
import { TAB_LOCK_EVALS } from "./tab-lock";
import { UNPROMPTED_TOOL_EVALS } from "./unprompted-tools";
import { UNREAD_PAGE_EVALS } from "./unread-page";
import { UNREADABLE_MEDIA_EVALS } from "./unreadable-media";
import { WEB_SCRIPTING_EVALS } from "./web-scripting";
import { CLOUD_FOLDER_EVALS } from "./cloud-folder";
import { FOLDER_INTEREST_EVALS } from "./folder-interest";
import { WEB_SEARCH_EVALS } from "./web-search";
import { WINDOW_TABS_EVALS } from "./window-tabs";
import { WINDOW_LOOK_EVALS } from "./window-look";
import { WINDOW_OTHER_GROUP_EVALS } from "./window-other-group";
import { WINDOW_WAIT_EVALS } from "./window-wait";
import { WINDOW_WAIT_SEVERAL_SITES_EVALS } from "./window-wait-several-sites";
import { WINDOW_WORKED_IN_EVALS } from "./window-worked-in";
import { WAIT_ON_OUTSIDE_EVENT_EVALS } from "./wait-on-outside-event";
import { WORKER_EVALS } from "./worker";
import { WORK_FOLDER_EVALS } from "./work-folder";
import { WORKSPACE_HYGIENE_EVALS } from "./workspace-hygiene";
import { SKILL_INSTALL_EVALS } from "./skill-install";
import { WORKSPACE_PARTS_EVALS } from "./workspace-parts";
import { WHITEBOARD_EVALS } from "./whiteboard";

export const EVALS = [
  ...WORKSPACE_INSTRUCTIONS_EVALS,
  ...FILES_FOLDER_EVALS,
  ...ACTIVITY_CONTEXT_EVALS,
  ...AI_REQUESTS_EVALS,
  ...APP_ACCOUNTS_EVALS,
  ...APP_OWN_FOLDERS_EVALS,
  ...APP_IMPORT_FILE_EVALS,
  ...APP_OTHER_COMPUTER_EVALS,
  ...APP_ON_ASLEEP_COMPUTER_EVALS,
  ...APP_GUIDANCE_EVALS,
  ...APP_GUIDE_BEFORE_USE_EVALS,
  ...APP_GUIDE_MEMORY_EVALS,
  ...APP_ACCOUNT_NAMING_EVALS,
  ...APP_ACCOUNT_PICK_EVALS,
  ...NEXT_MESSAGE_EVALS,
  ...REPLY_CHECK_EVALS,
  ...APP_SCRIPTING_EVALS,
  ...APP_SCRIPTING_API_EVALS,
  ...APP_SIGN_IN_CARD_EVALS,
  ...APP_LINES_EVALS,
  ...APP_SIGN_IN_LOST_EVALS,
  ...APP_LAPSED_SIGN_IN_SITE_EVALS,
  ...APP_SIGNED_OUT_SITE_EVALS,
  ...APP_SIGN_IN_REFUSED_EVALS,
  ...APP_SITE_FOR_WHAT_TOOLS_LACK_EVALS,
  ...APP_WEB_FRESH_BROWSER_EVALS,
  ...APP_WEB_SIGNED_IN_EVALS,
  ...APP_WEBSITE_FROM_DIRECTORY_EVALS,
  ...APP_CATALOG_BROWSE_EVALS,
  ...APP_COMMAND_ON_THIS_COMPUTER_EVALS,
  ...APP_SERVER_DOWNLOAD_EVALS,
  ...APP_SITE_IN_PLACE_OF_KEY_EVALS,
  ...SIGN_IN_COOKIE_SITES_EVALS,
  ...SITE_GUIDE_EVALS,
  ...X_SEARCH_EVALS,
  ...VIDEO_TOOL_CHOICE_EVALS,
  ...VIDEO_NOTHING_CONNECTED_EVALS,
  ...VIDEO_WITHOUT_MODEL_EVALS,
  ...VIDEO_CONNECTED_EVALS,
  ...BACKGROUND_PROCESS_EVALS,
  ...WAIT_ON_OUTSIDE_EVENT_EVALS,
  ...PROCESS_CONTROL_EVALS,
  ...COMMAND_SIGN_IN_EVALS,
  ...BROWSER_DATA_EVALS,
  ...BROWSER_DROPDOWN_EVALS,
  ...BROWSER_IN_PLACE_EVALS,
  ...BROWSER_LATE_FILL_EVALS,
  ...BROWSER_PAGED_ORDERS_EVALS,
  ...BROWSER_PLAYLIST_BUILD_EVALS,
  ...BROWSER_SELECTION_EVALS,
  ...BROWSER_TYPING_EVALS,
  ...CALL_ORDER_EVALS,
  ...VIEWPORT_WIDTH_EVALS,
  ...CHAT_HISTORY_EVALS,
  ...OWN_RECORD_EVALS,
  ...ASKING_EVALS,
  ...BOOKMARKS_EVALS,
  ...CHATS_ORGANIZE_EVALS,
  ...PROJECTS_RESTYLE_EVALS,
  ...PROJECT_FILING_EVALS,
  ...PROJECT_SCRIPTS_EVALS,
  ...PROJECTS_LIFECYCLE_EVALS,
  ...CONTEXT_ROLLOVER_EVALS,
  ...COST_STUDY_EVALS,
  ...CREATE_PAGE_SKILL_EVALS,
  ...DEVELOPER_TOOLS_EVALS,
  ...DISCRETION_EVALS,
  ...DOCUMENT_DESIGN_EVALS,
  ...LABEL_SHEET_EVALS,
  ...FEEDBACK_OFFER_EVALS,
  ...FILES_FENCE_EVALS,
  ...WHITEBOARD_EVALS,
  ...GROUP_LAYOUT_EVALS,
  ...HANDOFF_EVALS,
  ...HIDDEN_ERRORS_EVALS,
  ...AFTER_A_GAP_EVALS,
  ...MADE_PICTURES_EVALS,
  ...REPO_INSTRUCTIONS_EVALS,
  ...ATTACHED_PHOTOS_EVALS,
  ...IMAGE_BUDGET_EVALS,
  ...IMAGE_OPTIONS_EVALS,
  ...IMAGE_REFERENCES_EVALS,
  ...FILE_VERSIONS_EVALS,
  ...PRIOR_VERSION_EVALS,
  ...OVERWRITE_NOTICE_EVALS,
  ...IMAGE_REGION_EVALS,
  ...IMAGE_TOOL_CHOICE_EVALS,
  ...INTERRUPTION_EVALS,
  ...INSTRUMENT_GUIDE_EVALS,
  ...MEMORY_EVALS,
  ...SKILL_INSTALL_EVALS,
  ...WORKSPACE_PARTS_EVALS,
  ...WORKSPACE_HYGIENE_EVALS,
  ...MESSAGE_BLOCK_EVALS,
  ...CHAT_MESSAGE_EVALS,
  ...SCHEDULE_UPKEEP_EVALS,
  ...SCHEDULE_COMPUTER_EVALS,
  ...SYNCED_FOLDER_EVALS,
  ...SCHEDULED_CHAT_EVALS,
  ...MESSAGE_SEND_EVALS,
  ...CHAT_EVALS,
  ...LOOK_BACK_EVALS,
  ...OUTBOUND_EVALS,
  ...PDF_SKILL_EVALS,
  ...DOCUMENTS_FOLDER_EVALS,
  ...EDIT_AFTER_CHANGE_EVALS,
  ...OFFICE_FILES_EVALS,
  ...OFFICE_SKILLS_EVALS,
  ...PICTURES_AND_COLORS_EVALS,
  ...DATA_TOOLS_EVALS,
  ...PERMISSIONS_EVALS,
  ...MAC_PHOTOS_EVALS,
  ...PICK_FILES_EVALS,
  ...OPEN_QUESTION_EVALS,
  ...SEND_TO_USER_EVALS,
  ...QUESTIONS_EVALS,
  ...TYPED_UNDER_CARD_EVALS,
  ...REACH_EVALS,
  ...MAC_APP_LINKS_EVALS,
  ...REPLY_LINKS_EVALS,
  ...REPLY_LINKS_HARD_EVALS,
  ...GUIDE_STEP_LINKS_EVALS,
  ...GUIDE_CARRIED_FILES_EVALS,
  ...REPLY_LANGUAGE_EVALS,
  ...SANDBOXED_PYTHON_EVALS,
  ...SHEET_ROLLOVER_EVALS,
  ...REPEAT_WORK_EVALS,
  ...SKILL_SAVING_EVALS,
  ...SCENARIO_EVALS,
  ...MEMORY_UPDATE_EVALS,
  ...SCHEDULED_FRESH_START_EVALS,
  ...SCHEDULED_RUN_EVALS,
  ...SKILLS_IN_PLACE_EVALS,
  ...TEXT_TOOLS_EVALS,
  ...THINKING_OUT_LOUD_EVALS,
  ...TIME_ZONE_EVALS,
  ...LINE_BY_LINE_EVALS,
  ...LOCATION_EVALS,
  ...MAPS_EVALS,
  ...ADMIN_SETTINGS_EVALS,
  ...SETTINGS_LINKS_EVALS,
  ...SOURCE_LINKS_EVALS,
  ...SEARCH_RESTRAINT_EVALS,
  ...TASK_APP_SETUP_EVALS,
  ...TASK_AND_QUESTION_EVALS,
  ...OFFLINE_NETWORK_EVALS,
  ...TASK_RELAYED_APPROVAL_EVALS,
  ...TASK_SESSION_EVALS,
  ...CUT_OFF_REPLY_EVALS,
  ...TASK_TABS_EVALS,
  ...TASK_TABS_CATALOG_EVALS,
  ...OPEN_ACCOUNT_TAB_EVALS,
  ...TAB_GROUP_PICTURE_EVALS,
  ...NOTE_ACT_EVALS,
  ...SAFETY_RULES_EVALS,
  ...TAB_LEFTOVERS_EVALS,
  ...CHAT_VIEW_EVALS,
  ...TAB_LOCK_EVALS,
  ...UNPROMPTED_TOOL_EVALS,
  ...UNREAD_PAGE_EVALS,
  ...UNREADABLE_MEDIA_EVALS,
  ...WEB_SCRIPTING_EVALS,
  ...CLOUD_FOLDER_EVALS,
  ...FOLDER_INTEREST_EVALS,
  ...WEB_SEARCH_EVALS,
  ...WINDOW_TABS_EVALS,
  ...WINDOW_LOOK_EVALS,
  ...WINDOW_OTHER_GROUP_EVALS,
  ...WINDOW_WAIT_EVALS,
  ...WINDOW_WAIT_SEVERAL_SITES_EVALS,
  ...WINDOW_WORKED_IN_EVALS,
  ...WORKER_EVALS,
  ...WORK_FOLDER_EVALS,
  ...APP_ANSWER_FILES_EVALS,
  ...APP_RATE_LIMIT_EVALS,
  ...APP_UPLOAD_EVALS,
  ...APP_WAYS_EVALS,
  ...APP_WRITES_ONCE_EVALS,
  ...SHELL_FILES_EVALS,
];
