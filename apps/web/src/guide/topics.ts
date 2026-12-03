/**
 * The user guide: simple steps for every page (Guide button, next to the language switch). Each text is written in
 * English and Khmer side by side. [[Label]] is a button or page name: it is shown in bold with the same words as on
 * the screen, so it must be an existing t() text.
 */
export type Txt = [en: string, km: string];
/** everyone = whoever can open the app; admin = Company admin + HR; super = Company admin; approver = leave approvers. */
export type Who = 'everyone' | 'admin' | 'super' | 'approver';
export type GuideApp = 'admin' | 'staff' | 'manage';
export interface Topic {
  /** The page it explains; "?tab=" picks a tab. */
  to: string;
  /** Existing t() text. */
  title: string;
  who: Who;
  /** Replaces the standard "who can use it" line. */
  whoText?: Txt;
  steps: Txt[];
  note?: Txt;
  /** Other pages this topic also explains. */
  also?: RegExp;
}
export interface TopicGroup { title: string; topics: Topic[] }

const admin: TopicGroup[] = [
  { title: 'Start here', topics: [
    { to: '/admin#start', title: 'First set-up', who: 'admin', steps: [
      ['Open [[Settings]] → [[Branches]] and add your office with its place on the map.', 'បើក [[Settings]] → [[Branches]] រួចបន្ថែមការិយាល័យ ដោយកំណត់ទីតាំងលើផែនទី។'],
      ['Open [[QR codes]], create a QR, print it and put it at the entrance.', 'បើក [[QR codes]] បង្កើត QR បោះពុម្ព រួចបិទនៅច្រកចូល។'],
      ['Open [[Work schedules]] and set the working hours and the late time.', 'បើក [[Work schedules]] រួចកំណត់ម៉ោងធ្វើការ និងម៉ោងយឺត។'],
      ['Open [[Holidays]] and add the public holidays of the year.', 'បើក [[Holidays]] រួចបន្ថែមថ្ងៃឈប់សម្រាកបុណ្យប្រចាំឆ្នាំ។'],
      ['Open [[Departments & positions]] and add your departments, positions and leave approvers.', 'បើក [[Departments & positions]] រួចបន្ថែមនាយកដ្ឋាន តួនាទី និងអ្នកអនុម័តច្បាប់។'],
      ['Open [[Employees]] and add your staff. Give each person the temporary password.', 'បើក [[Employees]] រួចបន្ថែមបុគ្គលិក។ ផ្តល់ពាក្យសម្ងាត់បណ្តោះអាសន្នទៅម្នាក់ៗ។'],
    ], note: ['Do the steps in this order, because each step uses the one before it.', 'សូមធ្វើតាមលំដាប់នេះ ព្រោះជំហាននីមួយៗប្រើជំហានមុន។'] },
    { to: '/admin/password', title: 'Change password', who: 'everyone', steps: [
      ['Click your name at the top right.', 'ចុចលើឈ្មោះរបស់អ្នក នៅខាងលើស្តាំ។'],
      ['Click [[Change password]].', 'ចុច [[Change password]]។'],
      ['Type your current password, then the new password two times.', 'វាយពាក្យសម្ងាត់បច្ចុប្បន្ន រួចវាយពាក្យសម្ងាត់ថ្មីពីរដង។'],
      ['Click [[Save password]].', 'ចុច [[Save password]]។'],
    ], note: ['Use at least 8 characters with a letter and a number.', 'ប្រើយ៉ាងហោចណាស់ 8 តួ ដែលមានអក្សរ និងលេខ។'] },
  ] },
  { title: 'Overview', topics: [
    { to: '/admin', title: 'Dashboard', who: 'everyone', steps: [
      ['See how many people are present, late, absent or on leave.', 'មើលចំនួនអ្នកមានវត្តមាន យឺត អវត្តមាន ឬឈប់សម្រាក។'],
      ['Click a number to see the names.', 'ចុចលើលេខ ដើម្បីមើលឈ្មោះ។'],
      ['Look at [[Waiting for you:]] and click a request to open it.', 'មើល [[Waiting for you:]] រួចចុចលើសំណើ ដើម្បីបើក។'],
      ['To see another day, change the date at the top.', 'ដើម្បីមើលថ្ងៃផ្សេង សូមប្តូរកាលបរិច្ឆេទនៅខាងលើ។'],
    ], note: ['The numbers for today update by themselves every 30 seconds.', 'លេខសម្រាប់ថ្ងៃនេះ ធ្វើបច្ចុប្បន្នភាពដោយខ្លួនឯងរៀងរាល់ 30 វិនាទី។'] },
    { to: '/admin/live', title: 'Live attendance', who: 'everyone', steps: [
      ['See each person\'s check-in and check-out.', 'មើលម៉ោងចូល និងម៉ោងចេញរបស់បុគ្គលិកម្នាក់ៗ។'],
      ['Choose a status, for example [[Late]] or [[Not yet in]].', 'ជ្រើសរើសស្ថានភាព ឧ. [[Late]] ឬ [[Not yet in]]។'],
      ['Choose a branch or department, or search a name.', 'ជ្រើសរើសសាខា ឬនាយកដ្ឋាន ឬស្វែងរកឈ្មោះ។'],
      ['Click a name to open the employee\'s page.', 'ចុចលើឈ្មោះ ដើម្បីបើកទំព័របុគ្គលិក។'],
    ], note: ['The list updates by itself every 20 seconds.', 'បញ្ជីធ្វើបច្ចុប្បន្នភាពដោយខ្លួនឯងរៀងរាល់ 20 វិនាទី។'] },
    { to: '/admin/employees', title: 'Employees', who: 'admin', whoText: ['Everyone can look. Company admin and HR can add and change.', 'គ្រប់គ្នាអាចមើល។ អ្នកគ្រប់គ្រងក្រុមហ៊ុន និង HR អាចបន្ថែម និងកែប្រែ។'], steps: [
      ['Click [[Add employee]].', 'ចុច [[Add employee]]។'],
      ['Type the employee ID and name. Choose the department, branch and work schedule.', 'វាយលេខសម្គាល់ និងឈ្មោះ។ ជ្រើសរើសនាយកដ្ឋាន សាខា និងកាលវិភាគការងារ។'],
      ['Click [[Save]].', 'ចុច [[Save]]។'],
      ['Copy the temporary password and give it to the employee.', 'ចម្លងពាក្យសម្ងាត់បណ្តោះអាសន្ន រួចផ្តល់ទៅបុគ្គលិក។'],
      ['To add many people at once, click [[Import CSV]].', 'ដើម្បីបន្ថែមមនុស្សច្រើនក្នុងពេលតែមួយ ចុច [[Import CSV]]។'],
    ], note: ['The temporary password is shown only once. The employee must change it at the first sign-in.', 'ពាក្យសម្ងាត់បណ្តោះអាសន្នបង្ហាញតែម្តង។ បុគ្គលិកត្រូវប្តូរវានៅពេលចូលគណនីលើកដំបូង។'] },
    { to: '/admin/employees#one', also: /^\/admin\/employees\/.+/, title: 'Employee page', who: 'admin', steps: [
      ['Open [[Employees]] and click a name.', 'បើក [[Employees]] រួចចុចលើឈ្មោះ។'],
      ['Click [[Edit]] to change details, salary or role.', 'ចុច [[Edit]] ដើម្បីកែព័ត៌មាន ប្រាក់ខែ ឬតួនាទីប្រព័ន្ធ។'],
      ['Forgot the password? Click [[Reset password]] and give them the new one.', 'ភ្លេចពាក្យសម្ងាត់? ចុច [[Reset password]] រួចផ្តល់ពាក្យសម្ងាត់ថ្មីទៅគាត់។'],
      ['New phone? Click [[Reset phone]].', 'ប្តូរទូរស័ព្ទថ្មី? ចុច [[Reset phone]]។'],
      ['Missing a scan? Click [[Add correction]].', 'ខ្វះការស្កេន? ចុច [[Add correction]]។'],
      ['Left the company? Click [[Disable]].', 'ឈប់ធ្វើការហើយ? ចុច [[Disable]]។'],
    ], note: ['When you disable a person, their attendance history stays.', 'ពេលបិទបុគ្គលិក ប្រវត្តិវត្តមានរបស់គាត់នៅរក្សាទុកដដែល។'] },
  ] },
  { title: 'Requests', topics: [
    { to: '/admin/corrections', title: 'Corrections', who: 'admin', whoText: ['Everyone can look. Company admin and HR approve.', 'គ្រប់គ្នាអាចមើល។ អ្នកគ្រប់គ្រងក្រុមហ៊ុន និង HR ជាអ្នកអនុម័ត។'], steps: [
      ['Open the [[Pending]] tab.', 'បើកផ្ទាំង [[Pending]]។'],
      ['Read the date, the old time, the new time and the reason.', 'អានកាលបរិច្ឆេទ ម៉ោងចាស់ ម៉ោងថ្មី និងមូលហេតុ។'],
      ['Click [[Approve]] or [[Reject]]. You can write a note.', 'ចុច [[Approve]] ឬ [[Reject]]។ អ្នកអាចសរសេរកំណត់សម្គាល់។'],
      ['To fix a time yourself, click [[Add correction]].', 'ដើម្បីកែម៉ោងដោយខ្លួនឯង ចុច [[Add correction]]។'],
    ], note: ['When you approve, the attendance time changes. Every change is kept in the audit log.', 'ពេលអនុម័ត ម៉ោងវត្តមាននឹងផ្លាស់ប្តូរ។ រាល់ការកែត្រូវបានរក្សាទុកក្នុងកំណត់ហេតុ។'] },
    { to: '/admin/leave', title: 'Leave', who: 'everyone', whoText: ['Company admin and HR: the whole company. Manager: their departments.', 'អ្នកគ្រប់គ្រងក្រុមហ៊ុន និង HR៖ ក្រុមហ៊ុនទាំងមូល។ អ្នកគ្រប់គ្រង៖ នាយកដ្ឋានរបស់ខ្លួន។'], steps: [
      ['Open the [[Pending]] tab.', 'បើកផ្ទាំង [[Pending]]។'],
      ['Read the type, the dates and the reason. See who else is away.', 'អានប្រភេទ កាលបរិច្ឆេទ និងមូលហេតុ។ មើលថាមានអ្នកណាឈប់ដែរ។'],
      ['Click [[Approve]] or [[Reject]]. You can write a note.', 'ចុច [[Approve]] ឬ [[Reject]]។ អ្នកអាចសរសេរកំណត់សម្គាល់។'],
    ], note: ['You cannot approve your own leave. Someone else must do it.', 'អ្នកមិនអាចអនុម័តច្បាប់របស់ខ្លួនឯងបានទេ។ ត្រូវឱ្យអ្នកផ្សេងអនុម័ត។'] },
    { to: '/admin/leave-balance', title: 'Leave balance', who: 'everyone', steps: [
      ['Choose the year.', 'ជ្រើសរើសឆ្នាំ។'],
      ['Choose a department, or search a name.', 'ជ្រើសរើសនាយកដ្ឋាន ឬស្វែងរកឈ្មោះ។'],
      ['Read how many days are used and how many are left.', 'អានចំនួនថ្ងៃដែលបានប្រើ និងនៅសល់។'],
    ], note: ['Set the number of days in [[Settings]] → [[Leave]]. A new year is added to the list by itself.', 'កំណត់ចំនួនថ្ងៃនៅក្នុង [[Settings]] → [[Leave]]។ ឆ្នាំថ្មីបន្ថែមក្នុងបញ្ជីដោយខ្លួនឯង។'] },
    { to: '/admin/overtime', title: 'Overtime', who: 'everyone', whoText: ['Company admin and HR: the whole company. Manager: their departments.', 'អ្នកគ្រប់គ្រងក្រុមហ៊ុន និង HR៖ ក្រុមហ៊ុនទាំងមូល។ អ្នកគ្រប់គ្រង៖ នាយកដ្ឋានរបស់ខ្លួន។'], steps: [
      ['Choose the dates.', 'ជ្រើសរើសកាលបរិច្ឆេទ។'],
      ['Tick the days you want. You can approve fewer minutes.', 'គូសយកថ្ងៃដែលអ្នកចង់បាន។ អ្នកអាចអនុម័តនាទីតិចជាងនេះ។'],
      ['Click [[Approve selected]] or [[Reject selected]].', 'ចុច [[Approve selected]] ឬ [[Reject selected]]។'],
      ['To download, click [[Payroll (Excel)]].', 'ដើម្បីទាញយក ចុច [[Payroll (Excel)]]។'],
    ], note: ['If approval is on in the settings, overtime is paid only after it is approved.', 'ប្រសិនបើបើកការអនុម័តក្នុងការកំណត់ ម៉ោងបន្ថែមបានប្រាក់តែក្រោយពេលអនុម័ត។'] },
  ] },
  { title: 'People', topics: [
    { to: '/admin/devices', title: 'Phones', who: 'admin', whoText: ['Everyone can look. Company admin and HR approve.', 'គ្រប់គ្នាអាចមើល។ អ្នកគ្រប់គ្រងក្រុមហ៊ុន និង HR ជាអ្នកអនុម័ត។'], steps: [
      ['Open the [[Waiting for approval]] tab.', 'បើកផ្ទាំង [[Waiting for approval]]។'],
      ['Ask the employee if it is really their phone.', 'សួរបុគ្គលិកថា តើពិតជាទូរស័ព្ទរបស់គាត់មែនទេ។'],
      ['Click [[Approve]] or [[Reject]].', 'ចុច [[Approve]] ឬ [[Reject]]។'],
    ], note: ['Each person can use one phone. When you approve a new phone, the old phone stops working for attendance.', 'បុគ្គលិកម្នាក់ប្រើទូរស័ព្ទបានមួយ។ ពេលអនុម័តទូរស័ព្ទថ្មី ទូរស័ព្ទចាស់លែងប្រើចុះវត្តមានបាន។'] },
    { to: '/admin/organization', title: 'Departments & positions', who: 'admin', steps: [
      ['Type a name in [[New department]] or [[New position]], then click [[Add]].', 'វាយឈ្មោះក្នុង [[New department]] ឬ [[New position]] រួចចុច [[Add]]។'],
      ['Click the level next to a position to change it: [[Staff]], [[Manager]] or [[Top level]].', 'ចុចលើកម្រិតជិតតួនាទី ដើម្បីប្តូរ៖ [[Staff]] [[Manager]] ឬ [[Top level]]។'],
      ['In [[Min. at work]], type how many people must be at work.', 'ក្នុង [[Min. at work]] វាយចំនួនមនុស្សដែលត្រូវនៅធ្វើការ។'],
      ['In [[Leave approvers]], choose who approves leave for each department.', 'ក្នុង [[Leave approvers]] ជ្រើសរើសអ្នកអនុម័តច្បាប់សម្រាប់នាយកដ្ឋាននីមួយៗ។'],
    ], note: ['People in a Top level position do not need to scan.', 'អ្នកមានតួនាទីកម្រិតខ្ពស់ មិនចាំបាច់ស្កេនទេ។'] },
  ] },
  { title: 'Payroll', topics: [
    { to: '/admin/payroll', also: /^\/admin\/payroll\/.+/, title: 'Payroll', who: 'admin', whoText: ['Company admin and HR calculate. Only a Company admin locks and unlocks.', 'អ្នកគ្រប់គ្រងក្រុមហ៊ុន និង HR ជាអ្នកគណនា។ មានតែអ្នកគ្រប់គ្រងក្រុមហ៊ុនទេ ដែលចាក់សោ និងដោះសោ។'], steps: [
      ['Choose the month, then click the Calculate button.', 'ជ្រើសរើសខែ រួចចុចប៊ូតុងគណនា។'],
      ['Click an employee to see the full payslip. You can add a bonus or a deduction.', 'ចុចលើបុគ្គលិក ដើម្បីមើលប័ណ្ណប្រាក់ខែពេញលេញ។ អ្នកអាចបន្ថែមប្រាក់រង្វាន់ ឬការកាត់ប្រាក់។'],
      ['Check the warnings, then click [[Recalculate]] if you changed something.', 'ពិនិត្យការព្រមាន រួចចុច [[Recalculate]] ប្រសិនបើអ្នកបានកែអ្វីមួយ។'],
      ['When all is correct, click [[Approve & lock]].', 'ពេលត្រឹមត្រូវទាំងអស់ ចុច [[Approve & lock]]។'],
      ['After you pay the staff, click [[Mark as paid]].', 'ក្រោយបើកប្រាក់ឱ្យបុគ្គលិក ចុច [[Mark as paid]]។'],
    ], note: ['After locking, staff can see their payslips and the month cannot change. Use [[Unlock]] to fix a mistake.', 'ក្រោយចាក់សោ បុគ្គលិកអាចមើលប័ណ្ណប្រាក់ខែ ហើយខែនោះកែមិនបាន។ ប្រើ [[Unlock]] ដើម្បីកែកំហុស។'] },
    { to: '/admin/payroll?tab=advances', title: 'Salary advances', who: 'admin', steps: [
      ['Open [[Payroll]] → [[Salary advances]].', 'បើក [[Payroll]] → [[Salary advances]]។'],
      ['Click [[New advance]] and choose the employee.', 'ចុច [[New advance]] រួចជ្រើសរើសបុគ្គលិក។'],
      ['Type the amount given and the amount to repay each month.', 'វាយចំនួនទឹកប្រាក់ដែលបានផ្តល់ និងចំនួនសងក្នុងមួយខែ។'],
      ['Click [[Save]].', 'ចុច [[Save]]។'],
    ], note: ['The repayment is taken from the pay each month until it is finished.', 'ប្រាក់សងត្រូវកាត់ពីប្រាក់ខែរៀងរាល់ខែ រហូតដល់សងអស់។'] },
    { to: '/admin/payroll?tab=settings', title: 'Payroll settings', who: 'super', steps: [
      ['Open [[Payroll]] → [[Settings]].', 'បើក [[Payroll]] → [[Settings]]។'],
      ['Turn on what the payroll includes, for example overtime, tax and NSSF.', 'បើកអ្វីដែលរាប់ក្នុងប្រាក់បៀវត្ស ឧ. ម៉ោងបន្ថែម ពន្ធ និង ប.ស.ស.។'],
      ['For lateness, turn on [[Late / early-leave deduction]] and choose how to cut.', 'សម្រាប់ការយឺត បើក [[Late / early-leave deduction]] រួចជ្រើសរើសរបៀបកាត់។'],
      ['Click [[Save payroll settings]].', 'ចុច [[Save payroll settings]]។'],
    ], note: ['Check the tax and NSSF rates with your accountant.', 'សូមពិនិត្យអត្រាពន្ធ និង ប.ស.ស. ជាមួយគណនេយ្យករ។'] },
  ] },
  { title: 'Reports', topics: [
    { to: '/admin/reports', title: 'Reports', who: 'everyone', steps: [
      ['Choose a report, for example [[Monthly summary]].', 'ជ្រើសរើសរបាយការណ៍ ឧ. [[Monthly summary]]។'],
      ['Choose the dates, and a department or branch.', 'ជ្រើសរើសកាលបរិច្ឆេទ និងនាយកដ្ឋាន ឬសាខា។'],
      ['Click [[View]] to see it on the screen.', 'ចុច [[View]] ដើម្បីមើលលើអេក្រង់។'],
      ['Click Excel, CSV or PDF to download it.', 'ចុច Excel, CSV ឬ PDF ដើម្បីទាញយក។'],
    ], note: ['Managers see only their own departments.', 'អ្នកគ្រប់គ្រងមើលឃើញតែនាយកដ្ឋានរបស់ខ្លួនប៉ុណ្ណោះ។'] },
    { to: '/admin/rejected', title: 'Rejected scans', who: 'everyone', steps: [
      ['Choose the dates.', 'ជ្រើសរើសកាលបរិច្ឆេទ។'],
      ['Choose a reason, for example [[Outside area]].', 'ជ្រើសរើសមូលហេតុ ឧ. [[Outside area]]។'],
      ['Click [[map]] to see where the person was.', 'ចុច [[map]] ដើម្បីមើលថាគាត់នៅទីណា។'],
    ], note: ['These scans were refused, so they do not count as attendance.', 'ការស្កេនទាំងនេះត្រូវបានបដិសេធ ដូច្នេះមិនរាប់ជាវត្តមានទេ។'] },
  ] },
  { title: 'Settings', topics: [
    { to: '/admin/settings?tab=company', title: 'Company', who: 'super', steps: [
      ['Click [[Upload logo]] to add your logo.', 'ចុច [[Upload logo]] ដើម្បីដាក់ឡូហ្គោ។'],
      ['Type the company name and choose the time zone.', 'វាយឈ្មោះក្រុមហ៊ុន រួចជ្រើសរើសតំបន់ម៉ោង។'],
      ['Click [[Save company]].', 'ចុច [[Save company]]។'],
    ], note: ['The logo is printed on the QR posters.', 'ឡូហ្គោត្រូវបានបោះពុម្ពលើផ្ទាំង QR។'] },
    { to: '/admin/settings?tab=rules', title: 'Attendance rules', who: 'super', steps: [
      ['Choose the checks: GPS, and the registered phone.', 'ជ្រើសរើសការត្រួតពិនិត្យ៖ GPS និងទូរស័ព្ទដែលបានចុះឈ្មោះ។'],
      ['Choose how staff check in: by QR scan, or also with buttons.', 'ជ្រើសរើសរបៀបចុះវត្តមាន៖ ស្កេន QR ឬប្រើប៊ូតុងផងដែរ។'],
      ['Choose the rules for your company: [[One check-out a day]], [[Annual leave in full days only]] and [[Annual leave notice (working days)]].', 'ជ្រើសរើសច្បាប់សម្រាប់ក្រុមហ៊ុនអ្នក៖ [[One check-out a day]] [[Annual leave in full days only]] និង [[Annual leave notice (working days)]]។'],
      ['Set the allowed distance from the office.', 'កំណត់ចម្ងាយដែលអនុញ្ញាតពីការិយាល័យ។'],
      ['Click [[Save rules]].', 'ចុច [[Save rules]]។'],
    ], note: ['Keep GPS and the registered phone on, so nobody can scan for another person.', 'សូមបើក GPS និងទូរស័ព្ទដែលបានចុះឈ្មោះជានិច្ច ដើម្បីកុំឱ្យនរណាស្កេនជំនួសគ្នា។'] },
    { to: '/admin/settings?tab=overtime', title: 'Overtime', who: 'super', steps: [
      ['Choose if overtime needs approval.', 'ជ្រើសរើសថា តើម៉ោងបន្ថែមត្រូវការអនុម័តឬទេ។'],
      ['Set the pay for normal days, days off and public holidays.', 'កំណត់ប្រាក់សម្រាប់ថ្ងៃធម្មតា ថ្ងៃឈប់ និងថ្ងៃឈប់សម្រាកបុណ្យ។'],
      ['Click [[Save overtime settings]].', 'ចុច [[Save overtime settings]]។'],
    ], note: ['Set the minimum minutes of overtime in [[Attendance rules]].', 'កំណត់នាទីអប្បបរមានៃម៉ោងបន្ថែមក្នុង [[Attendance rules]]។'] },
    { to: '/admin/settings?tab=leave', title: 'Leave', who: 'super', steps: [
      ['Choose option 1 (days for each leave type) or option 2 (one total for the year).', 'ជ្រើសរើសជម្រើសទី 1 (ថ្ងៃតាមប្រភេទច្បាប់) ឬជម្រើសទី 2 (សរុបតែមួយសម្រាប់មួយឆ្នាំ)។'],
      ['Type the days per year.', 'វាយចំនួនថ្ងៃក្នុងមួយឆ្នាំ។'],
      ['Choose what happens when the days are used up.', 'ជ្រើសរើសអ្វីដែលត្រូវធ្វើ ពេលប្រើអស់ថ្ងៃ។'],
      ['Choose if unused hours move to the next year.', 'ជ្រើសរើសថា តើម៉ោងមិនបានប្រើយកទៅឆ្នាំក្រោយឬទេ។'],
      ['Click [[Save leave allowance]].', 'ចុច [[Save leave allowance]]។'],
    ], note: ['Set each employee\'s gender on their page. It decides maternity or paternity leave.', 'កំណត់ភេទរបស់បុគ្គលិកម្នាក់ៗនៅលើទំព័ររបស់គាត់។ វាកំណត់ច្បាប់មាតុភាព ឬបិតុភាព។'] },
    { to: '/admin/settings?tab=telegram', title: 'Telegram groups', who: 'admin', steps: [
      ['Click [[Connect a Telegram group]].', 'ចុច [[Connect a Telegram group]]។'],
      ['Telegram opens. Choose your group and confirm.', 'Telegram នឹងបើក។ ជ្រើសរើសក្រុមរបស់អ្នក រួចបញ្ជាក់។'],
      ['Choose what the group gets: check-ins, check-outs, leave or fix-scan requests.', 'ជ្រើសរើសសារដែលក្រុមទទួល៖ ចូល ចេញ ច្បាប់ ឬសំណើកែការស្កេន។'],
      ['If the group has topics, choose the topic for each kind of message.', 'ប្រសិនបើក្រុមមានប្រធានបទ ជ្រើសរើសប្រធានបទសម្រាប់សារនីមួយៗ។'],
      ['Click [[Send a test]] to check it.', 'ចុច [[Send a test]] ដើម្បីសាកល្បង។'],
    ], note: ['You must be an admin of the group. To add topics, give the bot the “Manage Topics” right in Telegram.', 'អ្នកត្រូវតែជាអ្នកគ្រប់គ្រងក្រុមនោះ។ ដើម្បីបន្ថែមប្រធានបទ សូមឱ្យសិទ្ធិ “Manage Topics” ដល់ bot ក្នុង Telegram។'] },
    { to: '/admin/settings?tab=integrations', title: 'Integrations', who: 'super', steps: [
      ['Type a name for the key and choose what it may do.', 'វាយឈ្មោះ key រួចជ្រើសរើសសិទ្ធិរបស់វា។'],
      ['Click [[Create API key]].', 'ចុច [[Create API key]]។'],
      ['Copy the key and put it in the other system, for example the fingerprint bridge.', 'ចម្លង key រួចដាក់ក្នុងប្រព័ន្ធផ្សេង ឧ. ZKTeco bridge។'],
      ['To stop a key, click [[Revoke]].', 'ដើម្បីបញ្ឈប់ key ចុច [[Revoke]]។'],
    ], note: ['The key is shown only once. Keep it secret, like a password.', 'Key បង្ហាញតែម្តង។ សូមរក្សាវាជាសម្ងាត់ ដូចពាក្យសម្ងាត់។'] },
    { to: '/admin/settings?tab=branches', title: 'Branches', who: 'admin', whoText: ['Everyone can look. Company admin and HR can add and change.', 'គ្រប់គ្នាអាចមើល។ អ្នកគ្រប់គ្រងក្រុមហ៊ុន និង HR អាចបន្ថែម និងកែប្រែ។'], steps: [
      ['Click [[Add branch]] and type the name and code.', 'ចុច [[Add branch]] រួចវាយឈ្មោះ និងលេខកូដ។'],
      ['Click the map at the office entrance, or click [[Use my current location]].', 'ចុចលើផែនទីត្រង់ច្រកចូលការិយាល័យ ឬចុច [[Use my current location]]។'],
      ['Type the allowed radius in meters.', 'វាយកាំដែលអនុញ្ញាតជាម៉ែត្រ។'],
      ['Click [[Save]].', 'ចុច [[Save]]។'],
    ], note: ['Phone GPS can be wrong by 20–50 m inside a building. A radius of 100–150 m works well for most offices.', 'GPS ទូរស័ព្ទអាចខុស 20–50 ម៉ែត្រក្នុងអគារ។ កាំ 100–150 ម៉ែត្រ ល្អសម្រាប់ការិយាល័យភាគច្រើន។'] },
    { to: '/admin/settings?tab=qr', title: 'QR codes', who: 'admin', steps: [
      ['Click [[New QR]] and choose the branch.', 'ចុច [[New QR]] រួចជ្រើសរើសសាខា។'],
      ['Click [[Create]].', 'ចុច [[Create]]។'],
      ['Click [[Print]] and put the poster at the entrance.', 'ចុច [[Print]] រួចបិទផ្ទាំងនៅច្រកចូល។'],
      ['If someone copied the QR, click the [[Regenerate]] button (round arrow) and print again.', 'ប្រសិនបើមានគេចម្លង QR ចុចប៊ូតុង [[Regenerate]] (សញ្ញាព្រួញវង់) រួចបោះពុម្ពម្តងទៀត។'],
    ], note: ['After Regenerate, the old poster stops working at once.', 'ក្រោយបង្កើតឡើងវិញ ផ្ទាំងចាស់ឈប់ដំណើរការភ្លាមៗ។'] },
    { to: '/admin/settings?tab=schedules', title: 'Work schedules', who: 'admin', whoText: ['Everyone can look. Company admin and HR can add and change.', 'គ្រប់គ្នាអាចមើល។ អ្នកគ្រប់គ្រងក្រុមហ៊ុន និង HR អាចបន្ថែម និងកែប្រែ។'], steps: [
      ['Click [[Add schedule]], or [[Edit]] on a schedule.', 'ចុច [[Add schedule]] ឬ [[Edit]] លើកាលវិភាគ។'],
      ['Set the start time, the end time and the lunch break.', 'កំណត់ម៉ោងចាប់ផ្តើម ម៉ោងបញ្ចប់ និងម៉ោងសម្រាកថ្ងៃត្រង់។'],
      ['Set how many minutes after the start is late.', 'កំណត់ចំនួននាទីក្រោយម៉ោងចាប់ផ្តើម ដែលរាប់ថាយឺត។'],
      ['If you want, set [[Check-in opens at]] and [[Check-out closes at]]. Outside these times the buttons are off.', 'បើចង់ កំណត់ [[Check-in opens at]] និង [[Check-out closes at]]។ ក្រៅម៉ោងទាំងនេះ ប៊ូតុងចុចមិនបានទេ។'],
      ['Choose the working days, then click [[Save]].', 'ជ្រើសរើសថ្ងៃធ្វើការ រួចចុច [[Save]]។'],
    ], note: ['To give a person another schedule, edit that person in [[Employees]].', 'ដើម្បីប្តូរកាលវិភាគឱ្យបុគ្គលិកម្នាក់ សូមកែប្រែគាត់ក្នុង [[Employees]]។'] },
    { to: '/admin/settings?tab=holidays', title: 'Holidays', who: 'admin', whoText: ['Everyone can look. Company admin and HR can add and delete.', 'គ្រប់គ្នាអាចមើល។ អ្នកគ្រប់គ្រងក្រុមហ៊ុន និង HR អាចបន្ថែម និងលុប។'], steps: [
      ['Choose the year with the arrows.', 'ជ្រើសរើសឆ្នាំដោយប្រើសញ្ញាព្រួញ។'],
      ['Choose the date and type the holiday name.', 'ជ្រើសរើសកាលបរិច្ឆេទ រួចវាយឈ្មោះថ្ងៃបុណ្យ។'],
      ['Click [[Add holiday]].', 'ចុច [[Add holiday]]។'],
    ], note: ['Nobody is absent on a holiday. Work on a holiday is overtime.', 'គ្មាននរណាអវត្តមាននៅថ្ងៃបុណ្យទេ។ ការធ្វើការនៅថ្ងៃបុណ្យ រាប់ជាម៉ោងបន្ថែម។'] },
  ] },
  { title: 'Administration', topics: [
    { to: '/admin/audit', title: 'Audit log', who: 'admin', steps: [
      ['Choose the dates.', 'ជ្រើសរើសកាលបរិច្ឆេទ។'],
      ['Choose a module, for example employees or payroll.', 'ជ្រើសរើសម៉ូឌុល ឧ. បុគ្គលិក ឬប្រាក់បៀវត្ស។'],
      ['Click a line to see what was before and after the change.', 'ចុចលើជួរមួយ ដើម្បីមើលទិន្នន័យមុន និងក្រោយការផ្លាស់ប្តូរ។'],
    ], note: ['Use it to see who changed something, and when.', 'ប្រើវាដើម្បីដឹងថា អ្នកណាបានផ្លាស់ប្តូរអ្វី និងពេលណា។'] },
  ] },
];

const staff: TopicGroup[] = [
  { title: 'Attendance', topics: [
    { to: '/app', title: 'Check in and out', who: 'everyone', steps: [
      ['Go to the office and turn on your phone\'s location.', 'ទៅការិយាល័យ រួចបើកទីតាំងលើទូរស័ព្ទ។'],
      ['Press [[CHECK IN]] when you come and [[CHECK OUT]] when you leave. No buttons? Scan the QR.', 'ចុច [[CHECK IN]] ពេលមកដល់ និង [[CHECK OUT]] ពេលចេញ។ គ្មានប៊ូតុង? សូមស្កេន QR។'],
      ['Wait until you see that it is recorded.', 'រង់ចាំរហូតឃើញថា បានកត់ត្រាហើយ។'],
    ], note: ['You must be at the office and use your registered phone. If your company allows one check-out a day, do it when you really go home.', 'អ្នកត្រូវនៅការិយាល័យ និងប្រើទូរស័ព្ទដែលបានចុះឈ្មោះ។ បើក្រុមហ៊ុនអ្នកអនុញ្ញាតចុះវត្តមានចេញតែម្តងក្នុងមួយថ្ងៃ សូមធ្វើពេលអ្នកទៅផ្ទះពិតប្រាកដ។'] },
    { to: '/app/scan', title: 'Scan QR', who: 'everyone', steps: [
      ['Press the round scan button at the bottom.', 'ចុចប៊ូតុងស្កេនរាងមូលនៅខាងក្រោម។'],
      ['Allow the camera and the location.', 'អនុញ្ញាតកាមេរ៉ា និងទីតាំង។'],
      ['Point the camera at the QR poster at the entrance.', 'តម្រង់កាមេរ៉ាទៅផ្ទាំង QR នៅច្រកចូល។'],
      ['Wait until you see that it is recorded.', 'រង់ចាំរហូតឃើញថា បានកត់ត្រាហើយ។'],
    ], note: ['If it does not work, open [[Check my phone]] in [[Profile]].', 'ប្រសិនបើមិនដំណើរការ សូមបើក [[Check my phone]] ក្នុង [[Profile]]។'] },
    { to: '/app/history', also: /^\/app\/today$/, title: 'History', who: 'everyone', steps: [
      ['Press [[History]] at the bottom.', 'ចុច [[History]] នៅខាងក្រោម។'],
      ['Use the arrows to choose the month.', 'ប្រើសញ្ញាព្រួញដើម្បីជ្រើសរើសខែ។'],
      ['See your days: present, late, absent or leave.', 'មើលថ្ងៃរបស់អ្នក៖ មានវត្តមាន យឺត អវត្តមាន ឬច្បាប់។'],
      ['If you worked overtime, press [[Add reason]] and say why.', 'ប្រសិនបើអ្នកធ្វើម៉ោងបន្ថែម ចុច [[Add reason]] រួចប្រាប់មូលហេតុ។'],
    ], note: ['Add reason shows only when overtime needs approval.', 'ប៊ូតុងបន្ថែមមូលហេតុ បង្ហាញតែពេលម៉ោងបន្ថែមត្រូវការអនុម័ត។'] },
    { to: '/app/corrections', title: 'Fix a scan', who: 'everyone', steps: [
      ['Press [[Fix a scan]] on the home page.', 'ចុច [[Fix a scan]] នៅទំព័រដើម។'],
      ['Choose the date, the time and which scan is wrong.', 'ជ្រើសរើសកាលបរិច្ឆេទ ម៉ោង និងការស្កេនដែលខុស។'],
      ['Write the reason, then press [[Send request]].', 'សរសេរមូលហេតុ រួចចុច [[Send request]]។'],
      ['Look at [[My requests]] to see the answer from HR.', 'មើល [[My requests]] ដើម្បីដឹងចម្លើយពី HR។'],
    ], note: ['Your time changes only after HR approves.', 'ម៉ោងរបស់អ្នកផ្លាស់ប្តូរតែក្រោយពេល HR អនុម័ត។'] },
  ] },
  { title: 'Leave', topics: [
    { to: '/app/leave', title: 'Leave', who: 'everyone', steps: [
      ['Press [[Leave]] at the bottom.', 'ចុច [[Leave]] នៅខាងក្រោម។'],
      ['See how many days you have, used and have left.', 'មើលចំនួនថ្ងៃដែលអ្នកមាន បានប្រើ និងនៅសល់។'],
      ['See your requests and their status.', 'មើលសំណើរបស់អ្នក និងស្ថានភាព។'],
      ['To stop a request that is waiting, press [[Cancel request]].', 'ដើម្បីបញ្ឈប់សំណើដែលកំពុងរង់ចាំ ចុច [[Cancel request]]។'],
    ] },
    { to: '/app/leave/new', title: 'Request leave', who: 'everyone', steps: [
      ['Press [[Request leave]] on the home page.', 'ចុច [[Request leave]] នៅទំព័រដើម។'],
      ['Choose the type of leave.', 'ជ្រើសរើសប្រភេទច្បាប់។'],
      ['Choose full days, a half day or hours, then the dates.', 'ជ្រើសរើសពេញថ្ងៃ កន្លះថ្ងៃ ឬម៉ោង រួចជ្រើសរើសកាលបរិច្ឆេទ។'],
      ['Write the reason, then press [[Send request]].', 'សរសេរមូលហេតុ រួចចុច [[Send request]]។'],
    ], note: ['Some companies ask for annual leave some working days before; the page shows it. For sick leave of 2 days or more, add a photo of the medical certificate.', 'ក្រុមហ៊ុនខ្លះតម្រូវឱ្យស្នើសុំច្បាប់ប្រចាំឆ្នាំមុនប៉ុន្មានថ្ងៃធ្វើការ ទំព័រនេះនឹងបង្ហាញ។ ច្បាប់ឈឺចាប់ពី 2 ថ្ងៃ សូមបន្ថែមរូបថតលិខិតពីគ្រូពេទ្យ។'] },
    { to: '/app/approvals', title: 'Approvals', who: 'approver', steps: [
      ['Press [[Approvals]] on the home page.', 'ចុច [[Approvals]] នៅទំព័រដើម។'],
      ['Read the request. See the leave balance and who else is away.', 'អានសំណើ។ មើលសមតុល្យច្បាប់ និងអ្នកដែលឈប់ដែរ។'],
      ['Press [[Approve]] or [[Reject]].', 'ចុច [[Approve]] ឬ [[Reject]]។'],
    ], note: ['The employee gets your answer in Telegram.', 'បុគ្គលិកទទួលចម្លើយរបស់អ្នកតាម Telegram។'] },
  ] },
  { title: 'Profile', topics: [
    { to: '/app/payslips', also: /^\/app\/payslips\/.+/, title: 'My payslips', who: 'everyone', steps: [
      ['Press [[Payslips]] on the home page.', 'ចុច [[Payslips]] នៅទំព័រដើម។'],
      ['Choose the month.', 'ជ្រើសរើសខែ។'],
      ['Press [[Download PDF]] to keep a copy.', 'ចុច [[Download PDF]] ដើម្បីរក្សាទុកមួយច្បាប់។'],
    ], note: ['A payslip shows after the payroll of that month is approved.', 'ប័ណ្ណប្រាក់ខែបង្ហាញក្រោយពេលប្រាក់ខែនៃខែនោះត្រូវបានអនុម័ត។'] },
    { to: '/app/device', title: 'Registered phone', who: 'everyone', steps: [
      ['Press [[Profile]] → [[Registered phone]].', 'ចុច [[Profile]] → [[Registered phone]]។'],
      ['If this phone is not registered, press [[Register this phone]].', 'ប្រសិនបើទូរស័ព្ទនេះមិនទាន់ចុះឈ្មោះ ចុច [[Register this phone]]។'],
      ['New phone? Ask HR to reset your phone first.', 'ទូរស័ព្ទថ្មី? សូមស្នើ HR ឱ្យកំណត់ទូរស័ព្ទឡើងវិញជាមុនសិន។'],
    ], note: ['You can use only one phone. A new phone may wait for approval from HR.', 'អ្នកប្រើបានតែទូរស័ព្ទមួយ។ ទូរស័ព្ទថ្មីអាចត្រូវរង់ចាំ HR អនុម័ត។'] },
    { to: '/app/check', title: 'Check my phone', who: 'everyone', steps: [
      ['Press [[Profile]] → [[Check my phone]].', 'ចុច [[Profile]] → [[Check my phone]]។'],
      ['Press [[Test location and camera]].', 'ចុច [[Test location and camera]]។'],
      ['If something stays red, take a screenshot and send it to HR.', 'ប្រសិនបើមានអ្វីនៅតែក្រហម សូមថតអេក្រង់ រួចផ្ញើទៅ HR។'],
    ] },
    { to: '/app/profile', title: 'Telegram', who: 'everyone', steps: [
      ['Press [[Profile]] and find Telegram.', 'ចុច [[Profile]] រួចរក Telegram។'],
      ['Press [[Connect Telegram]].', 'ចុច [[Connect Telegram]]។'],
      ['Telegram opens. Press Start, then come back to this app.', 'Telegram នឹងបើក។ ចុច Start រួចត្រឡប់មកកម្មវិធីនេះវិញ។'],
    ], note: ['After that, you get your check-ins, approvals and payslips in Telegram. You can also sign in from Telegram.', 'បន្ទាប់មក អ្នកទទួលដំណឹងចុះវត្តមាន ការអនុម័ត និងប័ណ្ណប្រាក់ខែក្នុង Telegram។ អ្នកក៏អាចចូលគណនីពី Telegram បានដែរ។'] },
    { to: '/app/password', title: 'Change password', who: 'everyone', steps: [
      ['Press [[Profile]] → [[Change password]].', 'ចុច [[Profile]] → [[Change password]]។'],
      ['Type your current password, then the new password two times.', 'វាយពាក្យសម្ងាត់បច្ចុប្បន្ន រួចវាយពាក្យសម្ងាត់ថ្មីពីរដង។'],
      ['Press [[Save password]].', 'ចុច [[Save password]]។'],
    ], note: ['Forgot your password? Ask HR to reset it.', 'ភ្លេចពាក្យសម្ងាត់? សូមស្នើ HR ឱ្យកំណត់ឡើងវិញ។'] },
  ] },
];

const manage: TopicGroup[] = [
  { title: 'Phone admin app', topics: [
    { to: '/manage', title: 'Today', who: 'everyone', steps: [
      ['See who is present, late, absent or on leave today.', 'មើលអ្នកមានវត្តមាន យឺត អវត្តមាន ឬឈប់សម្រាកថ្ងៃនេះ។'],
      ['Press a number to see the names.', 'ចុចលើលេខ ដើម្បីមើលឈ្មោះ។'],
      ['Look at [[Waiting for approval]] and press a request.', 'មើល [[Waiting for approval]] រួចចុចលើសំណើ។'],
    ] },
    { to: '/manage/live', title: 'Live attendance', who: 'everyone', steps: [
      ['Press [[Live]] at the bottom.', 'ចុច [[Live]] នៅខាងក្រោម។'],
      ['Choose a status, for example [[Late]].', 'ជ្រើសរើសស្ថានភាព ឧ. [[Late]]។'],
      ['Press a name to see that person.', 'ចុចលើឈ្មោះ ដើម្បីមើលបុគ្គលិកនោះ។'],
    ] },
    { to: '/manage/approvals', title: 'Approvals', who: 'everyone', whoText: ['Leave and overtime: everyone here. Phones and corrections: Company admin and HR.', 'ច្បាប់ និងម៉ោងបន្ថែម៖ គ្រប់គ្នានៅទីនេះ។ ទូរស័ព្ទ និងការកែតម្រូវ៖ អ្នកគ្រប់គ្រងក្រុមហ៊ុន និង HR។'], steps: [
      ['Press [[Approvals]] at the bottom.', 'ចុច [[Approvals]] នៅខាងក្រោម។'],
      ['Choose leave, overtime, phones or corrections.', 'ជ្រើសរើសច្បាប់ ម៉ោងបន្ថែម ទូរស័ព្ទ ឬការកែតម្រូវ។'],
      ['Read the request, then press [[Approve]] or [[Reject]].', 'អានសំណើ រួចចុច [[Approve]] ឬ [[Reject]]។'],
    ] },
    { to: '/manage/staff', also: /^\/manage\/staff\/.+/, title: 'Staff', who: 'everyone', steps: [
      ['Press [[Staff]] at the bottom and search a name.', 'ចុច [[Staff]] នៅខាងក្រោម រួចស្វែងរកឈ្មោះ។'],
      ['Press a name to see the attendance of the month.', 'ចុចលើឈ្មោះ ដើម្បីមើលវត្តមានក្នុងខែ។'],
      ['Press [[Call]] to phone the person.', 'ចុច [[Call]] ដើម្បីហៅទូរស័ព្ទទៅគាត់។'],
    ] },
    { to: '/manage/settings', title: 'Telegram alerts', who: 'everyone', steps: [
      ['Press [[More]] at the bottom.', 'ចុច [[More]] នៅខាងក្រោម។'],
      ['Connect your Telegram if it is not connected.', 'ភ្ជាប់ Telegram របស់អ្នក ប្រសិនបើមិនទាន់ភ្ជាប់។'],
      ['Turn on the alerts you want.', 'បើកការជូនដំណឹងដែលអ្នកចង់បាន។'],
      ['A Company admin can also set the [[Morning summary time]].', 'អ្នកគ្រប់គ្រងក្រុមហ៊ុនអាចកំណត់ [[Morning summary time]] បានដែរ។'],
    ], note: ['For salary, settings and reports, open the [[Full admin dashboard]].', 'សម្រាប់ប្រាក់ខែ ការកំណត់ និងរបាយការណ៍ សូមបើក [[Full admin dashboard]]។'] },
  ] },
];

export const GUIDE: Record<GuideApp, TopicGroup[]> = { admin, staff, manage };
