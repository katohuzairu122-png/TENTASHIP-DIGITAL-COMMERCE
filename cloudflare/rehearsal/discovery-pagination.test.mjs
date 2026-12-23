import {test} from 'node:test';
import {approve,approveStatement} from './approval-fixture.mjs';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';

import {createD1Application} from './application-d1.mjs';
import {searchDiscovery} from './discovery-d1.mjs';

const id = n => n.toString(16).padStart(32,'0');

test('SWEEP-01C discovery bounded pagination and privacy',
async t => {

    const mf = new Miniflare({
        modules:true,
        script:'export default {fetch(){return new Response("disabled",{status:404})}}',
        compatibilityDate:'2025-04-01',
        host:'127.0.0.1',
        port:0,
        d1Databases:{DB:'discovery-pagination'}
    });

    t.after(()=>mf.dispose());

    const db=await mf.getD1Database('DB');

    const migrations=JSON.parse(
        execFileSync(
            'python',
            ['cloudflare/rehearsal/split-migrations.py'],
            {encoding:'utf8'}
        )
    );

    for(const migration of migrations){
        await db.batch(
            migration.statements.map(s=>db.prepare(s))
        );
    }

    const app=createD1Application({
        db,
        custody:randomBytes(32),
        environment:'test',
        origin:()=> 'discovery-pagination'
    });

    const registration=await app(new Request(
        'http://127.0.0.1/api/v1/auth/register',
        {
            method:'POST',
            headers:{'Content-Type':'application/json'},
            body:JSON.stringify({
                email:'pagination@example.invalid',
                password:'synthetic-pagination-password'
            })
        }
    ));

    assert.equal(
        registration.status,201,
        await registration.clone().text()
    );

    const actor=await db.prepare(
        'SELECT id FROM users LIMIT 1'
    ).first();

    assert.ok(actor?.id);

    const expected=[];
    const privateMarker='PRIVATE-SNAPSHOT-MARKER';

    // 205 published candidates.
    // Candidates 1-100 are explicitly opted out.
    // Candidates 101-205 are opted in.
    // Candidates 206-215 are unpublished.

    for(let n=1;n<=215;n++){

        const business=id(n);
        const catalogue=id(10000+n);
        const audit=id(20000+n);
        const published=n<=205;
        const enabled=n>100;

        const snapshot=JSON.stringify({
            id:catalogue,
            name:'Synthetic catalogue '+n,
            private_marker:privateMarker,
            entries:Array.from({length:7},(_,i)=>({
                id:id(30000+n*10+i),
                name:'Synthetic item '+i,
                kind:'product',
                details:{
                    private_marker:privateMarker
                }
            }))
        });

        await db.batch([
            db.prepare(`
                INSERT INTO businesses
                (id,name,created_at)
                VALUES (?,?,unixepoch())
            `).bind(
                business,'Synthetic business '+n
            ),

            db.prepare(`
                INSERT INTO pcom_profiles (
                    business_id,
                    legal_identity,
                    workspace,
                    operating_model,
                    activity,
                    country,
                    revision,
                    contact_review,
                    identity_review,
                    eligibility_review,
                    publication
                ) VALUES (
                    ?,'individual','personal',
                    'home','products','UG',
                    1,1,1,1,?
                )
            `).bind(business,published?1:0),
            approveStatement(db,business),

            db.prepare(`
                INSERT INTO catalogues (
                    id,business_id,name,industry,
                    revision,status,public_version
                ) VALUES (?,?,?,?,1,?,?)
            `).bind(
                catalogue,
                business,
                'Synthetic catalogue '+n,
                'retail',
                published?'published':'draft',
                published?1:null
            ),

            db.prepare(`
                INSERT INTO catalogue_versions (
                    business_id,catalogue_id,
                    version,snapshot,
                    published_at,published_by
                ) VALUES (?,?,1,?,unixepoch(),?)
            `).bind(
                business,catalogue,snapshot,actor.id
            ),

            db.prepare(`
                INSERT INTO pcom_storefronts (
                    business_id,catalogue_id,
                    revision,current_alias,created_at
                ) VALUES (?,?,1,?,unixepoch())
            `).bind(
                business,catalogue,'pagination-'+n
            ),

            db.prepare(`
                INSERT INTO identity_audit (
                    id,business_id,actor_id,
                    action,target_id,created_at
                ) VALUES (?,?,?,?,?,unixepoch())
            `).bind(
                audit,business,actor.id,
                enabled
                    ?'pcom.discovery.enable'
                    :'pcom.discovery.disable',
                business
            )
        ]);

        if(published&&enabled){
            expected.push('/shop/'+business);
        }
    }

    async function page(params={}){
        const query=new URLSearchParams(params);

        const response=await app(new Request(
            'http://127.0.0.1/api/v1/public/discovery?'
            +query.toString()
        ));

        assert.equal(
            response.status,200,
            await response.clone().text()
        );

        return response.json();
    }

    // Empty page must retain its continuation cursor.
    const first=await page();

    assert.deepEqual(first.items,[]);
    assert.equal(first.next_cursor,id(100));

    const second=await page({
        after:first.next_cursor
    });

    assert.equal(second.items.length,100);
    assert.equal(second.next_cursor,id(200));

    const third=await page({
        after:second.next_cursor
    });

    assert.equal(third.items.length,5);
    assert.equal(third.next_cursor,null);

    const results=[
        ...first.items,
        ...second.items,
        ...third.items
    ];

    const paths=results.map(x=>x.path);

    assert.equal(paths.length,105);
    assert.equal(new Set(paths).size,105);
    assert.deepEqual(paths,expected);

    // Public response allowlist.
    const publicFields=[
        'activity','catalogue','country','items',
        'name','operating_model','path','workspace'
    ].sort();

    for(const item of results){

        assert.deepEqual(
            Object.keys(item).sort(),
            publicFields
        );

        assert.equal(item.items.length,5);

        for(const entry of item.items){
            assert.deepEqual(
                Object.keys(entry).sort(),
                ['kind','name','path']
            );
        }
    }

    assert.ok(
        !JSON.stringify(results).includes(privateMarker)
    );

    // Deterministic pagination under stable data.
    assert.deepEqual(
        await page({after:id(100)}),
        second
    );

    // Classification and search filters.
    const matching=await page({
        after:id(100),
        country:'UG',
        activity:'products',
        model:'home',
        q:'Synthetic item 6'
    });

    assert.equal(matching.items.length,100);

    for(const item of matching.items){
        assert.equal(item.items.length,1);
        assert.equal(
            item.items[0].name,'Synthetic item 6'
        );
    }

    const filtered=await page({
        after:id(100),
        country:'KW'
    });

    assert.deepEqual(filtered.items,[]);
    assert.equal(filtered.next_cursor,id(200));

    const end=await page({after:id(205)});

    assert.deepEqual(end,{
        items:[],
        next_cursor:null
    });

    // Invalid cursor rejected by actual HTTP router.
    const invalid=await app(new Request(
        'http://127.0.0.1/api/v1/public/discovery?after=invalid'
    ));

    assert.equal(invalid.status,400);

    // Verify SQL candidate limit and snapshot exclusion
    // using the actual D1 query, not a mocked result.

    const observed=[];

    const instrumented={
        prepare(sql){
            const statement=db.prepare(sql);

            return {
                bind(...args){
                    const bound=statement.bind(...args);

                    return {
                        async all(){
                            const result=await bound.all();

                            observed.push(result.results);

                            return result;
                        }
                    };
                }
            };
        }
    };

    const bounded=await searchDiscovery(instrumented);

    assert.deepEqual(bounded,first);
    assert.equal(observed.length,1);
    assert.equal(observed[0].length,101);

    for(const row of observed[0].slice(0,100)){
        assert.equal(row.snapshot,null);
    }

    // Institutional publication withdrawal.
    // Synthetic fixture only.

    await db.prepare(`
        UPDATE pcom_profiles
        SET publication=0
        WHERE business_id=?
    `).bind(id(101)).run();

    const withdrawn=await page({after:id(100)});

    assert.ok(
        !withdrawn.items.some(
            x=>x.path==='/shop/'+id(101)
        )
    );

    const audit=await db.prepare(`
        SELECT action FROM identity_audit
        WHERE business_id=?
    `).bind(id(101)).first();

    assert.equal(
        audit.action,'pcom.discovery.enable'
    );

    console.log(
        'PASS: 215 synthetic storefronts; '+
        '105 eligible; zero duplicates or omissions'
    );

    console.log(
        'PASS: Empty page continuation, filters, '+
        'privacy, withdrawal and bounded candidates'
    );
});
