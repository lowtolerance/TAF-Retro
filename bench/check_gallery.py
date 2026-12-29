"""Exercise the self-contained replay at desktop and mobile sizes, offline."""
from pathlib import Path
import argparse
from playwright.sync_api import sync_playwright

def check(browser, url, width, height, mobile):
    page = browser.new_page(viewport=dict(width=width, height=height),
                            is_mobile=mobile, has_touch=mobile, device_scale_factor=3 if mobile else 1, reduced_motion='reduce')
    page.set_default_timeout(5000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('https://**', lambda route: route.abort())
    page.route('http://**', lambda route: route.abort())
    page.goto(url)
    page.wait_for_selector('#player:visible')
    assert page.locator('#label').text_content() == 'Play'
    assert page.locator('article:visible').count() == 2
    assert page.locator('#link').input_value() == '32000'
    assert page.locator('#scrub').input_value() == '45'
    assert page.evaluate('''() => {
        return [...document.querySelectorAll('canvas')].every(c=>
          c.width===Math.round(c.getBoundingClientRect().width*devicePixelRatio) &&
          c.height===Math.round(c.getBoundingClientRect().height*devicePixelRatio));
    }''')
    page.select_option('#link','0')
    page.click('#next')
    assert '#047' in page.locator('.live').first.text_content()
    page.click('#back')
    assert '#046' in page.locator('.live').first.text_content()
    for rate in ['0','32000','96000']:
        page.select_option('#link',rate)
        for colors in ['16','256']:
            page.select_option('#colors',colors)
            for size in ['80','32']:
                page.select_option('#size',size)
                page.evaluate('''() => {
                    const target = document.querySelector('#scrub');
                    target.value = 0;
                    target.dispatchEvent(new Event('input'));
                }''')
                if rate!='0':
                    assert page.locator('.wait:visible').count() == 2
                page.evaluate('''() => {
                    const target = document.querySelector('#scrub');
                    target.value = 119;
                    target.dispatchEvent(new Event('input'));
                }''')
                assert page.evaluate('''() => {
                    const screens = [...document.querySelectorAll('canvas')];
                    return document.body.scrollWidth <= innerWidth &&
                        screens.every(c=>c.getContext('2d').getImageData(0,0,1,1).data[3]===255) &&
                        [...document.querySelectorAll('.title, dd')].every(e=>e.scrollWidth<=e.clientWidth+1)
                }'''),(width,size,colors,rate,errors)
                assert page.evaluate('''() => {
                    const rate = document.querySelector('#link').value;
                    const width = document.querySelector('#size').value;
                    const colors = document.querySelector('#colors').value;
                    const t = 119*1000/30;
                    return [...document.querySelectorAll('article')].every((el,i)=>{
                        const key = [width,colors,i+3].join('-');
                        const frame = rate==='0' ? 119 : data.links[rate][key].filter(e=>e[1]<=t).at(-1)[0];
                        return parseInt(el.querySelector('.live').textContent.slice(1),10) === frame+1;
                    });
                }'''), (size,colors,rate,errors)
                if rate=='0':
                    assert page.evaluate('''() => {
                        const [a,b]=document.querySelectorAll('canvas');
                        return a.toDataURL()===b.toDataURL();
                    }'''), (size,colors,errors)
    page.click('#metrics summary')
    assert page.locator('#linkstats tr').count() == 4
    assert page.locator('#fullstats tr').count() == 3
    assert page.evaluate('document.body.scrollWidth<=innerWidth')
    page.click('#toggle')
    page.wait_for_function('document.querySelector("#scrub").value!=="119"')
    page.click('#toggle')
    assert not errors, errors
    print(width,height, 'OK',page.locator('#finding').text_content())
    page.close()

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('gallery', type=Path)
    parser.add_argument('--chromium', type=str)
    args = parser.parse_args()
    url = args.gallery.resolve().as_uri()
    with sync_playwright() as pw:
        for engine in (pw.webkit,pw.chromium):
            print(engine.name,flush=True)
            exe = args.chromium if engine == pw.chromium else engine.executable_path
            browser = engine.launch(executable_path=exe)
            for size in [(375,812,True),(320,640,True),(844,390,True),(1280,900,False)]:
                check(browser,url,*size)
            browser.close()

if __name__ == '__main__':
    main()
