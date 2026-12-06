// node kb/test_concepts.js  - checks every question seen in runs 1-25 resolves to the expected answer
// needs a real profile: node kb/test_concepts.js [profile id]  (default: the active user)
global.window={};require('../extension/config.js');require('../extension/profile-merge.js');
const fs=require('fs'),path=require('path');const PD=path.join(__dirname,'..','extension','profiles');
const uid=process.argv[2]||JSON.parse(fs.readFileSync(path.join(PD,'index.json'),'utf8')).active;
const C=window.LEA_PROFILE.withProfile(window.LEA_CONFIG,JSON.parse(fs.readFileSync(path.join(PD,uid+'.json'),'utf8')));
const norm=s=>s.toLowerCase().replace(/[*?]/g,'').replace(/\s+/g,' ').trim();
const CON=C.concepts.map(([id,rx,a])=>({id,re:new RegExp(rx,'i'),a}));
const X=a=>{for(let i=0;i<3&&typeof a==='string'&&a.startsWith('@F:');i++)a=String(a.slice(3).split('.').reduce((o,k)=>o?.[k],C.facts));return a};
const res=q=>{const k=norm(q);if(C.bank[k]!==undefined)return['bank',X(C.bank[k])];for(const c of CON)if(c.re.test(k)&&X(c.a)!=='')return['concept:'+c.id,X(c.a)];return[null,null]};
const cases=[
["How many years of work experience do you have with Machine Tools","3"],["Are you comfortable commuting to this job's location?","Yes"],
["Have you completed the following level of education: Bachelor's Degree?","Yes"],["What is your level of proficiency in English?","Professional"],
["Have you deployed a machine learning model to production using tools like Docker, Kubernetes, or cloud services?","Yes"],
["We must fill this position urgently. Can you start immediately?","No"],["What is your CCTC (Per Annum)","480000"],["What is your ECTC (Per Annum)","900000"],
["What is your Notice Period (in days)","15"],["From scale 1-10, what is your proficiency in LLM Application Development, Agentic, and Python","9"],
["What is your current salary?","480000"],["What is your expected salary?","900000"],["What is your Salary expectation monthly","75000"],
["Are you legally authorized to work in the country for which you are applying?","Yes"],["Are you currently servicing Notice Period?","No"],
["How soon can you join (In days)","15"],["What is your current fixed Salary","480000"],["Have you completed the following level of education: Bachelor of Computer Applications & Master of Computer Applications?","No"],
["What is your current CTC (Fixed)","480000"],["Are you based out of Delhi / NCR location?","Yes"],["Do you have experience in the area of Voice AI / Telephony / Agentic AI?","Yes"],
["What's your notice period/ How soon you can join us (answers in number of days)","15"],["Are you staying in Delhi/NCR","Yes"],["Have you completed yours Masters","No"],
["Street","N34, Uttam Nagar East"],["City","Delhi"],["Province","Delhi"],["Postal Code","110059"],["Country","India"],["LinkedIn","https://www.linkedin.com/in/sarvesh-swami-10701e"],
["Facebook","NA"],["X (formerly Twitter)","https://x.com/dev_sarvi"],["Salutation","Mr."],["Skill Set","@SKILLS"],["Current Job Title","AI Engineer"],
["Are you willing to take a drug test, in accordance with local law/regulations?","Yes"],["What is your expected CTC","900000"],["What is your notice period","15"],
["How many years of work experience do you have with Software Engineering Practices","3"],["Do you have experience with generative Ai","Yes"],
["Experience with Agile methodologies (Scrum, Kanban) and project management tools such as Jira.","Yes"],
["Experience with Big Data technologies, cloud-based analytics, non-relational datastores, data visualization tools, and open-source tools for data processing","Yes"],
["How many years of hands-on experience do you have with Python and PyTorch","3"],["Have you published any research papers in AI/ML or Deep Learning","No"],
["What is your official Notice Period","15"],["Please enter your current ctc in INR","480000"],["Please select your total years of professional experience:","3"],
["Please select your total additional months of experience:","0 month"],["Select Your Preferred Work Location","?"],["Are you comfortable working in an onsite setting","Yes"],
["Summary","@SUMMARY"],["Headline","@HEADLINE"],["Mobile phone number","8290323758"],["Gender","Male"],["Date of Birth","@DOB"],["Do you have a disability?","@DECLINE"],
["Select Your Python Experience Level","Advanced – Experienced with complex applications, frameworks, optimization, or large codebases."],
["Job Title:","AI Engineer"],["Are you a friend or family of a current employee of the company?","No"],
["Do you currently hold any directorships or run any side businesses?","No"],["Have you independently implemented and evaluated ML models?","Yes"],
["Are you comfortable discussing your projects in depth?","Yes"],["Have you published any research papers in AI/ML or Deep Learning","No"],
["Title","Mr."],["Middle name","@SKIP"],["Have you Worked with exlservice.com (I) Pvt. Ltd. Or any Associate / Subsidiary Company ever before : If 'Yes' then please mention your Employee ID :","No"],
["Have you ever been convicted for any criminal offence (If yes please provide specify)","No"],["Do you have a Valid Indian Passport","Yes"],["What is your Salary ?","480000"],["When is your earliest realistic start date?","15"],["Please respond truthfully. What is your level of spoken and written English?","Professional|Fluent|Advanced"],["What is your expected salary?","900000"],
["Have you ever appeared for an Interview at any Exl location during the last 90 days","No"],["Have you worked with LangChain?","Yes"],["Can you join within 30 days post selection ?","Yes"],["Can you join within 2 months?","Yes"],
];
let bad=0;for(const[q,e]of cases){const[s,a]=res(q);const ok=e==='?'?true:a===e;if(!ok){bad++;console.log('FAIL',q,'=>',s,a,'expected',e)}}
console.log(cases.length-bad,'/',cases.length,'ok');
